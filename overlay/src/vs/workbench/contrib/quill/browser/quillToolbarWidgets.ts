/*---------------------------------------------------------------------------------------------
 *  Copyright (c) aaryanbindage. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, EventType, reset } from '../../../../base/browser/dom.js';
import { BaseActionViewItem, IActionViewItemOptions } from '../../../../base/browser/ui/actionbar/actionViewItems.js';
import { IAction, Separator, SubmenuAction, toAction } from '../../../../base/common/actions.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { MutableDisposable } from '../../../../base/common/lifecycle.js';
import { autorun } from '../../../../base/common/observable.js';
import { basename } from '../../../../base/common/resources.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { ILabelService, Verbosity } from '../../../../platform/label/common/label.js';
import { IWorkspaceContextService, WorkbenchState } from '../../../../platform/workspace/common/workspace.js';
import { isRecentFolder, isRecentWorkspace, IWorkspacesService } from '../../../../platform/workspaces/common/workspaces.js';
import { IHostService } from '../../../services/host/browser/host.js';
import { ISCMRepository, ISCMService } from '../../scm/common/scm.js';
import { IQuillRunService } from './quillRunService.js';

/** A toolbar button with an icon, a label and a chevron that opens a menu. */
abstract class QuillDropdownWidget extends BaseActionViewItem {

	private icon!: HTMLElement;
	private label!: HTMLElement;

	constructor(
		action: IAction,
		options: IActionViewItemOptions,
		private readonly className: string,
		@IContextMenuService protected readonly contextMenuService: IContextMenuService,
		@IHoverService private readonly widgetHoverService: IHoverService,
	) {
		super(undefined, action, options);
	}

	protected abstract override getTooltip(): string;
	protected abstract getMenuActions(): IAction[] | Promise<IAction[]>;
	protected abstract update(): void;

	override render(container: HTMLElement): void {
		super.render(container);
		container.classList.add('quill-widget-item');

		const button = append(container, $(`a.action-label.quill-widget.${this.className}`, { role: 'button', 'aria-haspopup': 'menu' }));
		this.icon = append(button, $('span.quill-widget-icon'));
		this.label = append(button, $('span.quill-widget-label'));
		append(button, $('span.quill-widget-chevron' + ThemeIcon.asCSSSelector(Codicon.chevronDown)));

		this._register(this.widgetHoverService.setupDelayedHover(button, () => ({ content: this.getTooltip(), appearance: { compact: true } })));
		this._register(addDisposableListener(button, EventType.CONTEXT_MENU, e => { e.preventDefault(); e.stopPropagation(); this.showMenu(); }));
		this.update();
	}

	override onClick(): void {
		this.showMenu();
	}

	private async showMenu(): Promise<void> {
		if (!this.element) {
			return;
		}
		const actions = await this.getMenuActions();
		const element = this.element;
		element.classList.add('open');
		this.contextMenuService.showContextMenu({
			getAnchor: () => element,
			getActions: () => actions,
			onHide: () => element.classList.remove('open')
		});
	}

	protected set(icon: HTMLElement, label: string, ariaLabel: string): void {
		if (!this.element) {
			return; // not rendered yet
		}
		reset(this.icon, icon);
		this.label.textContent = label;
		this.label.parentElement!.setAttribute('aria-label', ariaLabel);
	}

	protected override updateTooltip(): void { /* the widget has its own hover */ }
	protected override updateAriaLabel(): void { /* set together with the label */ }
}

const PROJECT_COLORS = 8;

function projectInitials(name: string): string {
	const words = name.split(/[^\p{L}\p{N}]+/u).filter(word => !!word);
	return words.slice(0, 2).map(word => [...word][0].toUpperCase()).join('') || 'Q';
}

function projectColor(name: string): number {
	let hash = 0;
	for (const char of name) {
		hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
	}
	return hash % PROJECT_COLORS;
}

export class QuillProjectWidget extends QuillDropdownWidget {

	constructor(
		action: IAction,
		options: IActionViewItemOptions,
		@IContextMenuService contextMenuService: IContextMenuService,
		@IHoverService hoverService: IHoverService,
		@IWorkspaceContextService private readonly contextService: IWorkspaceContextService,
		@ILabelService private readonly labelService: ILabelService,
		@IWorkspacesService private readonly workspacesService: IWorkspacesService,
		@IHostService private readonly hostService: IHostService,
		@ICommandService private readonly commandService: ICommandService,
	) {
		super(action, options, 'quill-project-widget', contextMenuService, hoverService);
		this._register(contextService.onDidChangeWorkspaceName(() => this.update()));
		this._register(contextService.onDidChangeWorkspaceFolders(() => this.update()));
		this._register(contextService.onDidChangeWorkbenchState(() => this.update()));
	}

	private get projectName(): string | undefined {
		return this.contextService.getWorkbenchState() === WorkbenchState.EMPTY
			? undefined
			: this.labelService.getWorkspaceLabel(this.contextService.getWorkspace(), { verbose: Verbosity.SHORT });
	}

	protected update(): void {
		const name = this.projectName;
		const badge = $('span.quill-project-badge', undefined, projectInitials(name ?? 'Quill'));
		badge.dataset.color = String(projectColor(name ?? 'Quill'));
		const label = name ?? localize('quillNoProject', "Open Project");
		this.set(badge, label, name ? localize('quillProjectAria', "Project: {0}", name) : label);
	}

	protected override getTooltip(): string {
		const folder = this.contextService.getWorkspace().folders.at(0);
		return folder ? this.labelService.getUriLabel(folder.uri) : localize('quillOpenProject', "Open a project");
	}

	protected async getMenuActions(): Promise<IAction[]> {
		const command = (id: string, label: string) => toAction({ id, label, run: () => this.commandService.executeCommand(id) });
		const actions: IAction[] = [
			command('quill.newProject', localize('quillNewProject', "New Quill Project...")),
			toAction({ id: 'quill.openProject', label: localize('quillOpen', "Open..."), run: () => this.commandService.executeCommand('workbench.action.files.openFolder') }),
			command('git.clone', localize('quillClone', "Clone Repository...")),
		];

		const current = this.contextService.getWorkspace().folders.at(0)?.uri.toString();
		const recent: IAction[] = [];
		for (const entry of (await this.workspacesService.getRecentlyOpened()).workspaces) {
			if (recent.length === 12) {
				break;
			}
			if (isRecentFolder(entry)) {
				if (entry.folderUri.toString() !== current) {
					recent.push(toAction({
						id: entry.folderUri.toString(),
						label: entry.label ?? this.labelService.getWorkspaceLabel(entry.folderUri, { verbose: Verbosity.LONG }),
						run: () => this.hostService.openWindow([{ folderUri: entry.folderUri }], { remoteAuthority: entry.remoteAuthority ?? null })
					}));
				}
			} else if (isRecentWorkspace(entry)) {
				recent.push(toAction({
					id: entry.workspace.id,
					label: entry.label ?? this.labelService.getWorkspaceLabel(entry.workspace, { verbose: Verbosity.LONG }),
					run: () => this.hostService.openWindow([{ workspaceUri: entry.workspace.configPath }], { remoteAuthority: entry.remoteAuthority ?? null })
				}));
			}
		}
		if (recent.length) {
			actions.push(new Separator(), new SubmenuAction('quill.recentProjects', localize('quillRecent', "Recent Projects"), recent));
		}
		if (current) {
			actions.push(new Separator(), command('workbench.action.closeFolder', localize('quillCloseProject', "Close Project")));
		}
		return actions;
	}
}

export class QuillVcsWidget extends QuillDropdownWidget {

	private readonly branchTracker = this._register(new MutableDisposable());
	private repository: ISCMRepository | undefined;
	private branch: string | undefined;

	constructor(
		action: IAction,
		options: IActionViewItemOptions,
		@IContextMenuService contextMenuService: IContextMenuService,
		@IHoverService hoverService: IHoverService,
		@ISCMService private readonly scmService: ISCMService,
		@ICommandService private readonly commandService: ICommandService,
	) {
		super(action, options, 'quill-vcs-widget', contextMenuService, hoverService);
		this._register(scmService.onDidAddRepository(() => this.track()));
		this._register(scmService.onDidRemoveRepository(() => this.track()));
		this.track();
	}

	private track(): void {
		const [repository] = this.scmService.repositories;
		this.repository = repository;
		this.branch = undefined;
		if (repository) {
			this.branchTracker.value = autorun(reader => {
				this.branch = repository.provider.historyProvider.read(reader)?.historyItemRef.read(reader)?.name;
				this.update();
			});
		} else {
			this.branchTracker.clear();
			this.update();
		}
	}

	protected update(): void {
		const label = this.branch ?? localize('quillVersionControl', "Version Control");
		this.set($('span' + ThemeIcon.asCSSSelector(Codicon.gitBranch)), label, this.branch ? localize('quillBranchAria', "Git branch: {0}", this.branch) : label);
	}

	protected override getTooltip(): string {
		return this.branch ? localize('quillBranch', "Git Branch: {0}", this.branch) : localize('quillVersionControl', "Version Control");
	}

	protected getMenuActions(): IAction[] {
		const command = (id: string, label: string) => toAction({ id, label, run: () => this.commandService.executeCommand(id) });
		if (!this.repository) {
			return [
				command('git.init', localize('quillGitInit', "Create Git Repository...")),
				command('git.clone', localize('quillClone', "Clone Repository...")),
			];
		}
		return [
			command('git.pull', localize('quillUpdateProject', "Update Project")),
			command('workbench.view.scm', localize('quillCommit', "Commit...")),
			command('git.push', localize('quillPush', "Push...")),
			new Separator(),
			command('git.branch', localize('quillNewBranch', "New Branch...")),
			command('git.checkout', localize('quillCheckout', "Checkout Branch or Tag...")),
			command('git.merge', localize('quillMerge', "Merge...")),
		];
	}
}

export class QuillRunConfigurationWidget extends QuillDropdownWidget {

	constructor(
		action: IAction,
		options: IActionViewItemOptions,
		@IContextMenuService contextMenuService: IContextMenuService,
		@IHoverService hoverService: IHoverService,
		@IQuillRunService private readonly runService: IQuillRunService,
		@ICommandService private readonly commandService: ICommandService,
	) {
		super(action, options, 'quill-run-widget', contextMenuService, hoverService);
		this._register(runService.onDidChange(() => this.update()));
	}

	protected update(): void {
		const selected = this.runService.selected;
		const label = selected ? basename(selected) : localize('quillCurrentFile', "Current File");
		this.set($(selected ? 'span.quill-file-glyph' : 'span.quill-current-file-glyph' + ThemeIcon.asCSSSelector(Codicon.file)), label, localize('quillRunConfigAria', "Run configuration: {0}", label));
	}

	protected override getTooltip(): string {
		return localize('quillRunConfig', "Select Run Configuration");
	}

	protected async getMenuActions(): Promise<IAction[]> {
		const selected = this.runService.selected?.toString();
		const files = await this.runService.findFiles();
		const actions: IAction[] = [
			toAction({ id: 'quill.currentFile', label: localize('quillCurrentFile', "Current File"), checked: !selected, run: () => this.runService.select(undefined) }),
		];
		if (files.length) {
			actions.push(new Separator(), ...files.map(file => toAction({
				id: file.resource.toString(),
				label: file.label,
				checked: file.resource.toString() === selected,
				run: () => this.runService.select(file.resource)
			})));
		}
		actions.push(new Separator(), toAction({ id: 'quill.emit', label: localize('quillShowIr', "Show LLVM IR"), enabled: !!this.runService.target, run: () => this.commandService.executeCommand('quill.emit', this.runService.target) }));
		return actions;
	}
}
