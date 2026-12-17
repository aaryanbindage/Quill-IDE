/*---------------------------------------------------------------------------------------------
 *  Copyright (c) aaryanbindage. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import './media/quill.css';
import './media/quillIcons.css';
import { mainWindow } from '../../../../base/browser/window.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { KeyChord, KeyCode, KeyMod } from '../../../../base/common/keyCodes.js';
import { KeybindingsRegistry, KeybindingWeight } from '../../../../platform/keybinding/common/keybindingsRegistry.js';
import { Disposable, MutableDisposable } from '../../../../base/common/lifecycle.js';
import { FontMeasurements } from '../../../../editor/browser/config/fontMeasurements.js';
import { localize, localize2 } from '../../../../nls.js';
import { IActionViewItemService } from '../../../../platform/actions/browser/actionViewItemService.js';
import { Action2, MenuId, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ContextKeyExpr, IContextKeyService } from '../../../../platform/contextkey/common/contextkey.js';
import { ILayoutService } from '../../../../platform/layout/browser/layoutService.js';
import { IQuickInputService } from '../../../../platform/quickinput/common/quickInput.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { ILabelService } from '../../../../platform/label/common/label.js';
import { IWorkspaceContextService } from '../../../../platform/workspace/common/workspace.js';
import { QuillMainToolbarLeft, QuillMainToolbarRight } from '../../../browser/parts/titlebar/quillMainToolbar.js';
import { IWorkbenchContribution, registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { EditorResourceAccessor, SideBySideEditor } from '../../../common/editor.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { IWorkbenchLayoutService } from '../../../services/layout/browser/layoutService.js';
import { IStatusbarEntry, IStatusbarEntryAccessor, IStatusbarService, StatusbarAlignment } from '../../../services/statusbar/browser/statusbar.js';
import { TASK_RUNNING_STATE } from '../../tasks/common/tasks.js';
import { IQuillRunService, QuillCanRunContext } from './quillRunService.js';
import { QuillProjectWidget, QuillRunConfigurationWidget, QuillVcsWidget } from './quillToolbarWidgets.js';
import { showSearchEverywhere } from './quillSearchEverywhere.js';
import { Parts } from '../../../services/layout/browser/layoutService.js';
import './quillEditorContributions.js';

/** Set by the Quill extension while a program it started in the Run console is running. */
const QUILL_RUNNING = 'quill.running';

const PROJECT_WIDGET = 'quill.toolbar.project';
const VCS_WIDGET = 'quill.toolbar.vcs';
const RUN_CONFIGURATION_WIDGET = 'quill.toolbar.runConfiguration';

//#region Main toolbar

// Widgets: the action only reserves the slot, the view item does the work.
for (const [id, menu, order, title] of [
	[PROJECT_WIDGET, QuillMainToolbarLeft, 1, localize2('quillProject', "Project")],
	[VCS_WIDGET, QuillMainToolbarLeft, 2, localize2('quillVcs', "Version Control")],
	[RUN_CONFIGURATION_WIDGET, QuillMainToolbarRight, 1, localize2('quillRunConfiguration', "Run Configuration")],
] as const) {
	registerAction2(class extends Action2 {
		constructor() {
			super({ id, title, menu: { id: menu, group: 'navigation', order } });
		}
		run(): void { }
	});
}

// Run actions forward the selected file to the commands of the Quill extension.
// IntelliJ IDEA's shortcut for running: ⌃R on macOS, Ctrl+Shift+F10 elsewhere.
const RUN_KEYBINDING = { primary: KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.F10, mac: { primary: KeyMod.WinCtrl | KeyCode.KeyR }, when: QuillCanRunContext, weight: KeybindingWeight.WorkbenchContrib + 1 };

for (const { id, command, title, icon, order, keybinding } of [
	{ id: 'quill.toolbar.run', command: 'quill.run', title: localize2('quillRun', "Run"), icon: Codicon.play, order: 2, keybinding: RUN_KEYBINDING },
	{ id: 'quill.toolbar.runChecked', command: 'quill.runChecked', title: localize2('quillRunChecked', "Run with Memory Check"), icon: Codicon.shield, order: 3 },
	{ id: 'quill.toolbar.build', command: 'quill.build', title: localize2('quillBuild', "Build Native Executable"), icon: Codicon.tools, order: 5 },
]) {
	registerAction2(class extends Action2 {
		constructor() {
			super({ id, title, icon, precondition: QuillCanRunContext, keybinding, menu: { id: QuillMainToolbarRight, group: 'navigation', order } });
		}
		async run(accessor: ServicesAccessor): Promise<void> {
			const target = accessor.get(IQuillRunService).target;
			if (target) {
				await accessor.get(ICommandService).executeCommand(command, target);
			}
		}
	});
}

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: 'quill.toolbar.stop',
			title: localize2('quillStop', "Stop"),
			icon: Codicon.debugStop,
			precondition: ContextKeyExpr.or(ContextKeyExpr.has(QUILL_RUNNING), TASK_RUNNING_STATE),
			menu: { id: QuillMainToolbarRight, group: 'navigation', order: 4 }
		});
	}
	async run(accessor: ServicesAccessor): Promise<void> {
		const commandService = accessor.get(ICommandService);
		if (accessor.get(IContextKeyService).getContextKeyValue<boolean>(QUILL_RUNNING)) {
			await commandService.executeCommand('quill.stop');
		} else {
			await commandService.executeCommand('workbench.action.tasks.terminate');
		}
	}
});

registerAction2(class extends Action2 {
	constructor() {
		super({
			id: 'quill.searchEverywhere',
			title: localize2('quillSearchEverywhere', "Search Everywhere"),
			icon: Codicon.search,
			f1: true,
			keybinding: { primary: KeyChord(KeyMod.Shift | KeyCode.Shift, KeyMod.Shift | KeyCode.Shift), weight: KeybindingWeight.WorkbenchContrib }, // double Shift
			menu: { id: QuillMainToolbarRight, group: 'navigation', order: 10 }
		});
	}
	run(accessor: ServicesAccessor): void {
		showSearchEverywhere(accessor.get(IQuickInputService), accessor.get(ILayoutService));
	}
});

// Recent Files, as in IDEA.
KeybindingsRegistry.registerKeybindingRule({
	id: 'workbench.action.showAllEditorsByMostRecentlyUsed',
	primary: KeyMod.CtrlCmd | KeyCode.KeyE,
	weight: KeybindingWeight.WorkbenchContrib + 1,
});

// Side tool windows hide with a "–" button in their header, like in IntelliJ IDEA.
// (The bottom panel's own hide button gets the same icon in panelActions.ts.)
registerAction2(class extends Action2 {
	constructor() {
		super({
			id: 'quill.hideSideToolWindow',
			title: localize2('quillHideToolWindow', "Hide"),
			icon: Codicon.remove,
			menu: { id: MenuId.SidebarTitle, group: 'navigation', order: 1000 }
		});
	}
	run(accessor: ServicesAccessor): void {
		accessor.get(IWorkbenchLayoutService).setPartHidden(true, Parts.SIDEBAR_PART);
	}
});

class QuillToolbarContribution implements IWorkbenchContribution {

	static readonly ID = 'workbench.contrib.quillToolbar';

	constructor(@IActionViewItemService actionViewItemService: IActionViewItemService) {
		actionViewItemService.register(QuillMainToolbarLeft, PROJECT_WIDGET, (action, options, instantiationService) => instantiationService.createInstance(QuillProjectWidget, action, options));
		actionViewItemService.register(QuillMainToolbarLeft, VCS_WIDGET, (action, options, instantiationService) => instantiationService.createInstance(QuillVcsWidget, action, options));
		actionViewItemService.register(QuillMainToolbarRight, RUN_CONFIGURATION_WIDGET, (action, options, instantiationService) => instantiationService.createInstance(QuillRunConfigurationWidget, action, options));
	}
}

//#endregion

/** Marks every workbench window so that quill.css applies, and loads the bundled fonts. */
class QuillLookContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'workbench.contrib.quillLook';

	constructor(@IWorkbenchLayoutService layoutService: IWorkbenchLayoutService) {
		super();
		for (const container of layoutService.containers) {
			container.classList.add('quill-ui');
		}
		this._register(layoutService.onDidAddContainer(({ container }) => container.classList.add('quill-ui')));

		// The editor caches character widths, so measure again once the bundled font is in.
		const fonts = mainWindow.document.fonts;
		Promise.all([fonts.load('13px "JetBrains Mono"'), fonts.load('bold 13px "JetBrains Mono"'), fonts.load('italic 13px "JetBrains Mono"')])
			.then(() => FontMeasurements.clearAllFontInfos(), () => { /* keep the fallback font */ });
	}
}

/** The navigation bar: the path of the active file at the start of the status bar. */
class QuillNavigationBarContribution extends Disposable implements IWorkbenchContribution {

	static readonly ID = 'workbench.contrib.quillNavigationBar';

	private readonly entry = this._register(new MutableDisposable<IStatusbarEntryAccessor>());

	constructor(
		@IStatusbarService private readonly statusbarService: IStatusbarService,
		@IEditorService private readonly editorService: IEditorService,
		@ILabelService private readonly labelService: ILabelService,
		@IWorkspaceContextService private readonly contextService: IWorkspaceContextService,
	) {
		super();
		this._register(this.editorService.onDidActiveEditorChange(() => this.update()));
		this._register(this.contextService.onDidChangeWorkspaceFolders(() => this.update()));
		this._register(this.labelService.onDidChangeFormatters(() => this.update()));
		this.update();
	}

	private update(): void {
		const path = this.getPath();
		if (!path.length) {
			this.entry.clear();
			return;
		}
		const entry: IStatusbarEntry = {
			name: localize('quillNavigationBar', "Navigation Bar"),
			// Escape icon syntax, so that a file called "$(x)" is shown as it is.
			text: path.map(segment => segment.replace(/\$\(/g, '\\$(')).join(' $(chevron-right) '),
			ariaLabel: path.join(' / '),
			tooltip: localize('quillRevealInProject', "Select in Project View"),
			command: 'workbench.files.action.showActiveFileInExplorer',
		};
		if (this.entry.value) {
			this.entry.value.update(entry);
		} else {
			this.entry.value = this.statusbarService.addEntry(entry, 'quill.navigationBar', StatusbarAlignment.LEFT, Number.MAX_SAFE_INTEGER);
		}
	}

	private getPath(): string[] {
		const resource = EditorResourceAccessor.getOriginalUri(this.editorService.activeEditor, { supportSideBySide: SideBySideEditor.PRIMARY });
		const folder = resource && this.contextService.getWorkspaceFolder(resource);
		if (!resource || !folder) {
			const root = this.contextService.getWorkspace().folders.at(0);
			return root ? [root.name] : [];
		}
		const relative = this.labelService.getUriLabel(resource, { relative: true, noPrefix: true, separator: '/' });
		return [folder.name, ...relative.split('/').filter(segment => !!segment)];
	}
}

registerWorkbenchContribution2(QuillToolbarContribution.ID, QuillToolbarContribution, WorkbenchPhase.BlockStartup);
registerWorkbenchContribution2(QuillLookContribution.ID, QuillLookContribution, WorkbenchPhase.BlockStartup);
registerWorkbenchContribution2(QuillNavigationBarContribution.ID, QuillNavigationBarContribution, WorkbenchPhase.BlockRestore);
