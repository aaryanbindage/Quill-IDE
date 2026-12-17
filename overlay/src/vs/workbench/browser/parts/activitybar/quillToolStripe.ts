/*---------------------------------------------------------------------------------------------
 *  Copyright (c) aaryanbindage. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, clearNode, EventType } from '../../../../base/browser/dom.js';
import { HoverPosition } from '../../../../base/browser/ui/hover/hoverWidget.js';
import { toAction } from '../../../../base/common/actions.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Emitter } from '../../../../base/common/event.js';
import { Disposable, DisposableStore } from '../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { localize } from '../../../../nls.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { IViewDescriptorService, ViewContainer, ViewContainerLocation } from '../../../common/views.js';
import { IActivityService, NumberBadge } from '../../../services/activity/common/activity.js';
import { IWorkbenchLayoutService, Parts, Position } from '../../../services/layout/browser/layoutService.js';
import { IPaneCompositePartService } from '../../../services/panecomposite/browser/panecomposite.js';

/** Bottom tool windows that always have a button, in order. Others live under "More". */
const PRIMARY_TOOL_WINDOWS = ['workbench.panel.output', 'terminal', 'workbench.panel.markers'];

/** Built-in tool windows that are only offered under "More" until they are opened. */
const SECONDARY_TOOL_WINDOWS = new Set(['workbench.panel.repl', '~remote.forwardedPortsContainer', 'workbench.panel.comments', 'workbench.panel.testResults', 'refactorPreview']);

/**
 * The lower group of the tool window stripe. Each button toggles one tool window of the
 * bottom panel, so the panel needs no tab strip of its own.
 */
export class QuillToolStripe extends Disposable {

	static readonly BUTTON_SIZE = 32;
	static readonly GAP = 6;

	readonly element = $('.quill-tool-stripe', { role: 'toolbar', 'aria-label': localize('quillToolStripe', "Tool Windows") });

	private readonly _onDidChange = this._register(new Emitter<void>());
	readonly onDidChange = this._onDidChange.event;

	private readonly buttons = this._register(new DisposableStore());
	private readonly models = this._register(new DisposableStore());
	private count = 0;
	private renderedKey = '';

	constructor(
		@IViewDescriptorService private readonly viewDescriptorService: IViewDescriptorService,
		@IPaneCompositePartService private readonly paneCompositeService: IPaneCompositePartService,
		@IWorkbenchLayoutService private readonly layoutService: IWorkbenchLayoutService,
		@IActivityService private readonly activityService: IActivityService,
		@IContextMenuService private readonly contextMenuService: IContextMenuService,
		@IHoverService private readonly hoverService: IHoverService,
		@IKeybindingService private readonly keybindingService: IKeybindingService,
	) {
		super();

		this._register(this.viewDescriptorService.onDidChangeViewContainers(() => this.trackContainers()));
		this._register(this.viewDescriptorService.onDidChangeContainerLocation(() => this.trackContainers()));
		this._register(this.paneCompositeService.onDidPaneCompositeOpen(e => e.viewContainerLocation === ViewContainerLocation.Panel && this.render()));
		this._register(this.paneCompositeService.onDidPaneCompositeClose(e => e.viewContainerLocation === ViewContainerLocation.Panel && this.render()));
		this._register(this.layoutService.onDidChangePartVisibility(e => e.partId === Parts.PANEL_PART && this.render()));
		this._register(this.activityService.onDidChangeActivity(() => this.render()));

		// Up and Down move within the stripe; leaving its top is handled by the activity bar.
		this._register(addDisposableListener(this.element, EventType.KEY_DOWN, e => {
			const buttons = Array.from(this.element.children) as HTMLElement[];
			const index = buttons.indexOf(this.element.ownerDocument.activeElement as HTMLElement);
			const next = e.key === 'ArrowDown' ? index + 1 : e.key === 'ArrowUp' ? index - 1 : -1;
			if (index !== -1 && next >= 0 && next < buttons.length) {
				e.preventDefault();
				e.stopPropagation();
				buttons[next].focus();
			}
		}));

		this.trackContainers();
	}

	create(parent: HTMLElement): void {
		append(parent, this.element);
	}

	focus(): void {
		// eslint-disable-next-line no-restricted-syntax
		this.element.querySelector<HTMLElement>('.quill-stripe-button')?.focus();
	}

	getHeight(): number {
		return this.count * QuillToolStripe.BUTTON_SIZE + Math.max(0, this.count - 1) * QuillToolStripe.GAP;
	}

	private trackContainers(): void {
		this.models.clear();
		for (const container of this.viewDescriptorService.getViewContainersByLocation(ViewContainerLocation.Panel)) {
			const model = this.viewDescriptorService.getViewContainerModel(container);
			this.models.add(model.onDidChangeActiveViewDescriptors(() => this.render()));
			this.models.add(model.onDidChangeContainerInfo(() => this.render()));
		}
		this.render();
	}

	private getToolWindows(): ViewContainer[] {
		return this.viewDescriptorService.getViewContainersByLocation(ViewContainerLocation.Panel)
			.filter(container => this.viewDescriptorService.getViewContainerModel(container).activeViewDescriptors.length > 0);
	}

	private get activeId(): string | undefined {
		return this.layoutService.isVisible(Parts.PANEL_PART) ? this.paneCompositeService.getActivePaneComposite(ViewContainerLocation.Panel)?.getId() : undefined;
	}

	private toggle(id: string): void {
		if (this.activeId === id) {
			this.layoutService.setPartHidden(true, Parts.PANEL_PART);
		} else {
			this.paneCompositeService.openPaneComposite(id, ViewContainerLocation.Panel, true);
		}
	}

	private render(): void {
		const activeId = this.activeId;
		const all = this.getToolWindows();
		const rank = (c: ViewContainer) => {
			const index = PRIMARY_TOOL_WINDOWS.indexOf(c.id);
			return index === -1 ? PRIMARY_TOOL_WINDOWS.length : index;
		};
		const shown = all.filter(c => c.id === activeId || !SECONDARY_TOOL_WINDOWS.has(c.id)).sort((a, b) => rank(a) - rank(b));
		const badges = new Map(shown.map(c => [c.id, this.getBadge(c.id)]));

		// Activity and view events are frequent: only touch the DOM when something visible changed.
		const key = JSON.stringify([activeId, all.length, shown.map(c => [c.id, this.viewDescriptorService.getViewContainerModel(c).title, badges.get(c.id)])]);
		if (key === this.renderedKey) {
			return;
		}
		this.renderedKey = key;

		// Rebuilding drops focus, so remember which button had it.
		const focused = this.element.ownerDocument.activeElement;
		const focusedId = focused && this.element.contains(focused) ? (focused as HTMLElement).dataset.id : undefined;

		this.buttons.clear();
		clearNode(this.element);

		if (all.length > shown.length) {
			const more = this.addButton('more', localize('quillMoreToolWindows', "More Tool Windows"), Codicon.ellipsis, false, () => {
				this.contextMenuService.showContextMenu({
					getAnchor: () => more,
					getActions: () => all.map(c => toAction({
						id: c.id,
						label: this.viewDescriptorService.getViewContainerModel(c).title,
						checked: c.id === this.activeId,
						run: () => this.toggle(c.id)
					}))
				});
			});
		}

		for (const container of shown) {
			const model = this.viewDescriptorService.getViewContainerModel(container);
			const icon = ThemeIcon.isThemeIcon(model.icon) ? model.icon : Codicon.window;
			const keybinding = model.keybindingId ? this.keybindingService.lookupKeybinding(model.keybindingId)?.getLabel() : undefined;
			const button = this.addButton(container.id, keybinding ? `${model.title} (${keybinding})` : model.title, icon, container.id === activeId, () => this.toggle(container.id));
			const badge = badges.get(container.id);
			if (badge) {
				append(button, $('span.quill-stripe-badge', undefined, badge));
			}
		}

		if (focusedId) {
			// eslint-disable-next-line no-restricted-syntax
			this.element.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusedId)}"]`)?.focus();
		}

		const count = this.element.childElementCount;
		if (count !== this.count) {
			this.count = count;
			this._onDidChange.fire();
		}
	}

	private getBadge(id: string): string | undefined {
		const badge = this.activityService.getViewContainerActivities(id).map(a => a.badge).find(b => b instanceof NumberBadge);
		if (!(badge instanceof NumberBadge) || badge.number <= 0) {
			return undefined;
		}
		return badge.number > 99 ? '99+' : String(badge.number);
	}

	private addButton(id: string, label: string, icon: ThemeIcon, checked: boolean, run: () => void): HTMLElement {
		const button = append(this.element, $('button.quill-stripe-button', { type: 'button', 'aria-label': label, 'aria-pressed': String(checked), 'data-id': id }));
		button.classList.toggle('checked', checked);
		append(button, $('span' + ThemeIcon.asCSSSelector(icon)));
		this.buttons.add(addDisposableListener(button, EventType.CLICK, () => run()));
		this.buttons.add(this.hoverService.setupDelayedHover(button, () => ({
			content: label,
			position: { hoverPosition: this.layoutService.getSideBarPosition() === Position.LEFT ? HoverPosition.RIGHT : HoverPosition.LEFT },
			appearance: { compact: true, showPointer: true }
		})));
		return button;
	}
}
