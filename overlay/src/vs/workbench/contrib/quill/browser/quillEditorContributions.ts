/*---------------------------------------------------------------------------------------------
 *  Copyright (c) aaryanbindage. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, EventType, reset } from '../../../../base/browser/dom.js';
import { renderIcon } from '../../../../base/browser/ui/iconLabel/iconLabels.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { MarkdownString } from '../../../../base/common/htmlContent.js';
import { Disposable, DisposableStore } from '../../../../base/common/lifecycle.js';
import { Schemas } from '../../../../base/common/network.js';
import { basename } from '../../../../base/common/resources.js';
import { ICodeEditor, IOverlayWidget, IOverlayWidgetPosition, MouseTargetType, OverlayWidgetPositionPreference } from '../../../../editor/browser/editorBrowser.js';
import { EditorContributionInstantiation, registerEditorContribution } from '../../../../editor/browser/editorExtensions.js';
import { IEditorContribution } from '../../../../editor/common/editorCommon.js';
import { TrackedRangeStickiness } from '../../../../editor/common/model.js';
import { ModelDecorationOptions } from '../../../../editor/common/model/textModel.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IMarkerService, MarkerSeverity } from '../../../../platform/markers/common/markers.js';

/**
 * The inspection widget in the top right corner of the editor: a green check when the file
 * has no problems, otherwise the number of errors and warnings. Clicking it goes to the next
 * problem.
 */
class QuillInspectionWidget extends Disposable implements IEditorContribution, IOverlayWidget {

	static readonly ID = 'editor.contrib.quillInspectionWidget';

	private readonly domNode = $('.quill-inspection-widget');
	private readonly update = this._register(new RunOnceScheduler(() => this.render(), 100));
	private added = false;

	readonly allowEditorOverflow = false;

	constructor(
		private readonly editor: ICodeEditor,
		@IMarkerService private readonly markerService: IMarkerService,
		@ICommandService private readonly commandService: ICommandService,
	) {
		super();
		if (editor.isSimpleWidget) {
			return;
		}
		this.domNode.setAttribute('role', 'button');
		this.domNode.tabIndex = -1;
		this._register(addDisposableListener(this.domNode, EventType.CLICK, e => {
			e.preventDefault();
			if (this.domNode.classList.contains('has-problems')) {
				this.editor.focus();
				this.commandService.executeCommand('editor.action.marker.nextInFiles');
			}
		}));
		this._register(editor.onDidChangeModel(() => this.update.schedule(0)));
		this._register(markerService.onMarkerChanged(resources => {
			const uri = this.editor.getModel()?.uri;
			if (uri && resources.some(resource => resource.toString() === uri.toString())) {
				this.update.schedule();
			}
		}));
		this.update.schedule(0);
	}

	getId(): string {
		return QuillInspectionWidget.ID;
	}

	getDomNode(): HTMLElement {
		return this.domNode;
	}

	getPosition(): IOverlayWidgetPosition {
		return { preference: OverlayWidgetPositionPreference.TOP_RIGHT_CORNER };
	}

	private render(): void {
		const model = this.editor.getModel();
		const show = !!model && (model.uri.scheme === Schemas.file || model.uri.scheme === Schemas.untitled || model.uri.scheme === Schemas.vscodeRemote);
		if (!show) {
			if (this.added) {
				this.editor.removeOverlayWidget(this);
				this.added = false;
			}
			return;
		}

		let errors = 0, warnings = 0, infos = 0;
		for (const marker of this.markerService.read({ resource: model.uri })) {
			if (marker.severity === MarkerSeverity.Error) {
				errors++;
			} else if (marker.severity === MarkerSeverity.Warning) {
				warnings++;
			} else if (marker.severity === MarkerSeverity.Info) {
				infos++;
			}
		}

		const parts: HTMLElement[] = [];
		const count = (icon: typeof Codicon.error, n: number, kind: string) => {
			if (n > 0) {
				parts.push($(`span.quill-inspection-count.${kind}`, undefined, renderIcon(icon), $('span', undefined, String(n))));
			}
		};
		count(Codicon.error, errors, 'error');
		count(Codicon.warning, warnings, 'warning');
		count(Codicon.info, infos, 'info');

		const hasProblems = parts.length > 0;
		if (hasProblems) {
			parts.push($('span.quill-inspection-nav', undefined, renderIcon(Codicon.chevronUp), renderIcon(Codicon.chevronDown)));
		} else {
			parts.push($('span.quill-inspection-ok', undefined, renderIcon(Codicon.check)));
		}
		reset(this.domNode, ...parts);
		this.domNode.classList.toggle('has-problems', hasProblems);
		this.domNode.title = hasProblems
			? localize('quillInspectionProblems', "{0} errors, {1} warnings. Click to go to the next problem.", errors, warnings)
			: localize('quillInspectionOk', "No problems found");

		if (!this.added) {
			this.editor.addOverlayWidget(this);
			this.added = true;
		} else {
			this.editor.layoutOverlayWidget(this);
		}
	}

	override dispose(): void {
		if (this.added) {
			this.editor.removeOverlayWidget(this);
		}
		super.dispose();
	}
}

/** Green run icons in the gutter next to a Quill program's entry point, as in IntelliJ IDEA. */
class QuillRunGutter extends Disposable implements IEditorContribution {

	static readonly ID = 'editor.contrib.quillRunGutter';

	private static readonly MAIN = /^\s*static\s+def\s+main\s*\(/;
	private static readonly CLASS = /^class\s+\w+/;

	private readonly decorations = this.editor.createDecorationsCollection();
	private readonly modelListeners = this._register(new DisposableStore());
	private readonly update = this._register(new RunOnceScheduler(() => this.render(), 250));
	private runLines = new Set<number>();

	constructor(
		private readonly editor: ICodeEditor,
		@ICommandService private readonly commandService: ICommandService,
	) {
		super();
		if (editor.isSimpleWidget) {
			return;
		}
		this._register(editor.onDidChangeModel(() => this.watchModel()));
		this._register(editor.onDidChangeModelLanguage(() => this.update.schedule(0)));
		this._register(editor.onMouseDown(e => {
			const line = e.target.position?.lineNumber;
			if (e.target.type === MouseTargetType.GUTTER_GLYPH_MARGIN && line && this.runLines.has(line) && e.event.leftButton) {
				e.event.preventDefault();
				const model = this.editor.getModel();
				if (model) {
					this.commandService.executeCommand('quill.run', model.uri);
				}
			}
		}));
		this.watchModel();
	}

	private watchModel(): void {
		this.modelListeners.clear();
		const model = this.editor.getModel();
		if (model) {
			this.modelListeners.add(model.onDidChangeContent(() => this.update.schedule()));
		}
		this.update.schedule(0);
	}

	private render(): void {
		const model = this.editor.getModel();
		this.runLines = new Set();
		if (!model || model.getLanguageId() !== 'quill') {
			this.decorations.clear();
			return;
		}

		let classLine = 0;
		for (let line = 1; line <= model.getLineCount(); line++) {
			const text = model.getLineContent(line);
			if (QuillRunGutter.CLASS.test(text)) {
				classLine = line;
			} else if (QuillRunGutter.MAIN.test(text)) {
				if (classLine) {
					this.runLines.add(classLine);
				}
				this.runLines.add(line);
			}
		}

		const options = ModelDecorationOptions.register({
			description: 'quill-run-gutter',
			glyphMarginClassName: 'quill-run-glyph',
			glyphMarginHoverMessage: new MarkdownString(localize('quillRunGutter', "Run '{0}'", basename(model.uri))),
			stickiness: TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
		});
		this.decorations.set([...this.runLines].map(line => ({ range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 }, options })));
	}
}

registerEditorContribution(QuillInspectionWidget.ID, QuillInspectionWidget, EditorContributionInstantiation.AfterFirstRender);
registerEditorContribution(QuillRunGutter.ID, QuillRunGutter, EditorContributionInstantiation.AfterFirstRender);
