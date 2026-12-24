/*---------------------------------------------------------------------------------------------
 *  Copyright (c) aaryanbindage. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { Extensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { Registry } from '../../../../platform/registry/common/platform.js';

/**
 * Quill IDE's default settings. They have to be registered in code: the desktop workbench
 * does not read `configurationDefaults` from product.json. Users can still override each one.
 *
 * This module must load before the configuration service starts, so it is imported at the
 * top of workbench.common.main.ts.
 */
Registry.as<IConfigurationRegistry>(Extensions.Configuration).registerDefaultConfigurations([{
	preventExperimentOverride: true,
	overrides: {
		// Look
		'workbench.colorTheme': 'Quill Dark',
		'workbench.preferredDarkColorTheme': 'Quill Dark',
		'workbench.preferredLightColorTheme': 'Quill Light',
		'workbench.iconTheme': 'quill-icons',
		'workbench.experimental.modernUI': true,
		'workbench.experimental.modernUIEditorTabStyle': 'connected', // restyled in quill.css: IDEA's underlined tabs
		'workbench.tree.indent': 16,
		'workbench.tree.renderIndentGuides': 'none',
		'workbench.layoutControl.enabled': false,
		'workbench.navigationControl.enabled': false,
		'window.commandCenter': false,
		'window.titleBarStyle': 'custom',
		'window.menuBarVisibility': 'compact',
		'window.title': '${rootName}${separator}${activeEditorShort}',
		'breadcrumbs.enabled': false, // the status bar shows the path instead

		// Start without sign-in prompts, the AI side bar or the VS Code welcome page
		'workbench.startupEditor': 'none',
		'workbench.welcomePage.walkthroughs.openOnInstall': false,
		'workbench.welcomePage.experimentalOnboarding': false,
		'workbench.secondarySideBar.defaultVisibility': 'hidden',
		'workbench.tips.enabled': true,
		'chat.disableAIFeatures': true,
		'telemetry.telemetryLevel': 'off',

		// Editor
		'editor.fontFamily': '\'JetBrains Mono\', Menlo, Consolas, monospace',
		'editor.fontSize': 13,
		'editor.lineHeight': 1.4,
		'editor.glyphMargin': true, // run icons
		'editor.overviewRulerBorder': false,
		'editor.hideCursorInOverviewRuler': true,
		'editor.scrollbar.verticalScrollbarSize': 10,
		'editor.scrollbar.horizontalScrollbarSize': 10,
		'git.blame.statusBarItem.enabled': false,
		'editor.fontLigatures': true,
		'editor.minimap.enabled': false,
		'editor.renderLineHighlight': 'all',
		'editor.guides.indentation': true,
		'editor.guides.highlightActiveIndentation': true,
		'editor.guides.bracketPairs': false,
		'editor.bracketPairColorization.enabled': false,
		'editor.cursorSmoothCaretAnimation': 'on',
		'editor.smoothScrolling': true,
		'editor.stickyScroll.enabled': true,
		'editor.inlayHints.enabled': 'on',
		'terminal.integrated.fontFamily': '\'JetBrains Mono\', Menlo, Consolas, monospace',
		'terminal.integrated.fontSize': 13,

		// Behaviour
		'explorer.compactFolders': true,
		'explorer.confirmDragAndDrop': false,
		'files.autoSave': 'onFocusChange',
		// New untitled files are Quill, so there's no VS Code "Select a language" hint
		'files.defaultLanguage': 'quill',
		'workbench.editor.empty.hint': 'hidden',
		'[quill]': { 'editor.tabSize': 4, 'editor.insertSpaces': true, 'editor.detectIndentation': false },
	}
}]);
