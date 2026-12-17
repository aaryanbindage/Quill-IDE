/*---------------------------------------------------------------------------------------------
 *  Copyright (c) aaryanbindage. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, EventType } from '../../../../base/browser/dom.js';
import { Event } from '../../../../base/common/event.js';
import { DisposableStore } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ILayoutService } from '../../../../platform/layout/browser/layoutService.js';
import { IQuickInputService, IQuickPick, IQuickPickItem } from '../../../../platform/quickinput/common/quickInput.js';

interface ISearchTab {
	readonly label: string;
	readonly prefix: string;
}

const TABS: readonly ISearchTab[] = [
	{ label: localize('quillSearchAll', "All"), prefix: '' },
	{ label: localize('quillSearchSymbols', "Symbols"), prefix: '#' },
	{ label: localize('quillSearchActions', "Actions"), prefix: '>' },
	{ label: localize('quillSearchText', "Text"), prefix: '%' },
];

function tabOf(value: string): number {
	const index = TABS.findIndex(tab => tab.prefix && value.startsWith(tab.prefix));
	return index === -1 ? 0 : index;
}

/**
 * Search Everywhere: quick access with a row of tabs above it, as in IntelliJ IDEA.
 * Tab and Shift+Tab switch between them and keep what was typed.
 */
export function showSearchEverywhere(quickInputService: IQuickInputService, layoutService: ILayoutService, tabIndex = 0): void {
	quickInputService.quickAccess.show(TABS[tabIndex].prefix);

	const widget = layoutService.activeContainer.querySelector<HTMLElement>('.quick-input-widget');
	if (!widget || widget.querySelector('.quill-search-tabs')) {
		updateTabs(widget, tabIndex);
		return;
	}

	const store = new DisposableStore();
	const tabs = $('.quill-search-tabs');
	tabs.setAttribute('role', 'tablist');
	TABS.forEach((tab, index) => {
		const button = $('button.quill-search-tab', { type: 'button', role: 'tab' }, tab.label);
		store.add(addDisposableListener(button, EventType.MOUSE_DOWN, e => {
			e.preventDefault(); // keep the focus in the input
			select(index);
		}));
		tabs.appendChild(button);
	});
	widget.insertBefore(tabs, widget.firstChild);
	widget.classList.add('quill-search-everywhere');
	updateTabs(widget, tabIndex);

	const currentValue = () => (quickInputService.currentQuickInput as IQuickPick<IQuickPickItem> | undefined)?.value ?? '';
	const select = (index: number) => {
		const value = currentValue();
		const query = value.slice(TABS[tabOf(value)].prefix.length);
		quickInputService.quickAccess.show(TABS[index].prefix + query);
		updateTabs(widget, index);
	};

	store.add(addDisposableListener(widget, EventType.KEY_DOWN, e => {
		if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
			e.preventDefault();
			e.stopPropagation();
			const current = tabOf(currentValue());
			select((current + (e.shiftKey ? TABS.length - 1 : 1)) % TABS.length);
		}
	}, true));
	store.add(addDisposableListener(widget, EventType.INPUT, () => updateTabs(widget, tabOf(currentValue()))));

	// Quick access is reused by every other picker, so take the tabs away when it closes.
	store.add(Event.once(quickInputService.onHide)(() => {
		tabs.remove();
		widget.classList.remove('quill-search-everywhere');
		store.dispose();
	}));
}

function updateTabs(widget: HTMLElement | null, active: number): void {
	widget?.querySelectorAll('.quill-search-tab').forEach((tab, index) => {
		tab.classList.toggle('active', index === active);
		tab.setAttribute('aria-selected', String(index === active));
	});
}
