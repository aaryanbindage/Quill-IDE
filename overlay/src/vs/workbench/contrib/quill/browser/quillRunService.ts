/*---------------------------------------------------------------------------------------------
 *  Copyright (c) aaryanbindage. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { Emitter, Event } from '../../../../base/common/event.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { extname } from '../../../../base/common/resources.js';
import { URI } from '../../../../base/common/uri.js';
import { localize } from '../../../../nls.js';
import { IContextKey, IContextKeyService, RawContextKey } from '../../../../platform/contextkey/common/contextkey.js';
import { FileChangeType, IFileService } from '../../../../platform/files/common/files.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';
import { ILabelService } from '../../../../platform/label/common/label.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { IWorkspaceContextService } from '../../../../platform/workspace/common/workspace.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { ISearchService, QueryType } from '../../../services/search/common/search.js';

export const QuillCanRunContext = new RawContextKey<boolean>('quillCanRun', false, localize('quillCanRunContext', "Whether the selected run configuration has a Quill file to run."));

export const IQuillRunService = createDecorator<IQuillRunService>('quillRunService');

/** Tracks which Quill file the main toolbar runs: a chosen file, or whichever is open. */
export interface IQuillRunService {
	readonly _serviceBrand: undefined;
	readonly onDidChange: Event<void>;
	/** The chosen file, or undefined for "Current File". */
	readonly selected: URI | undefined;
	/** The file Run acts on now, if there is one. */
	readonly target: URI | undefined;
	select(file: URI | undefined): void;
	findFiles(): Promise<{ resource: URI; label: string }[]>;
}

const STORAGE_KEY = 'quill.runConfiguration';
const MAX_FILES = 30;

class QuillRunService extends Disposable implements IQuillRunService {

	declare readonly _serviceBrand: undefined;

	private readonly _onDidChange = this._register(new Emitter<void>());
	readonly onDidChange = this._onDidChange.event;

	private _selected: URI | undefined;
	private readonly canRun: IContextKey<boolean>;

	constructor(
		@IStorageService private readonly storageService: IStorageService,
		@IEditorService private readonly editorService: IEditorService,
		@IWorkspaceContextService private readonly contextService: IWorkspaceContextService,
		@ISearchService private readonly searchService: ISearchService,
		@ILabelService private readonly labelService: ILabelService,
		@IFileService private readonly fileService: IFileService,
		@IContextKeyService contextKeyService: IContextKeyService,
	) {
		super();
		this.canRun = QuillCanRunContext.bindTo(contextKeyService);

		const stored = this.storageService.get(STORAGE_KEY, StorageScope.WORKSPACE);
		if (stored) {
			const resource = URI.parse(stored);
			this._selected = resource;
			// Fall back to "Current File" if the chosen file has gone since the last session.
			this.fileService.exists(resource).then(exists => {
				if (!exists && this._selected === resource) {
					this.select(undefined);
				}
			});
		}

		this._register(this.fileService.onDidFilesChange(e => {
			if (this._selected && e.contains(this._selected, FileChangeType.DELETED)) {
				this.select(undefined);
			}
		}));
		this._register(this.editorService.onDidActiveEditorChange(() => this.updateContext()));
		this.updateContext();
	}

	get selected(): URI | undefined {
		return this._selected;
	}

	get target(): URI | undefined {
		if (this._selected) {
			return this._selected;
		}
		const active = this.editorService.activeEditor?.resource;
		return active && extname(active) === '.ql' ? active : undefined;
	}

	select(file: URI | undefined): void {
		this._selected = file;
		if (file) {
			this.storageService.store(STORAGE_KEY, file.toString(), StorageScope.WORKSPACE, StorageTarget.MACHINE);
		} else {
			this.storageService.remove(STORAGE_KEY, StorageScope.WORKSPACE);
		}
		this.updateContext();
		this._onDidChange.fire();
	}

	async findFiles(): Promise<{ resource: URI; label: string }[]> {
		const folders = this.contextService.getWorkspace().folders;
		if (!folders.length) {
			return [];
		}
		const { results } = await this.searchService.fileSearch({
			type: QueryType.File,
			folderQueries: folders.map(folder => ({ folder: folder.uri })),
			includePattern: { '**/*.ql': true },
			maxResults: MAX_FILES,
		});
		return results
			.map(({ resource }) => ({ resource, label: this.labelService.getUriLabel(resource, { relative: true }) }))
			.sort((a, b) => a.label.localeCompare(b.label));
	}

	private updateContext(): void {
		this.canRun.set(!!this.target);
	}
}

registerSingleton(IQuillRunService, QuillRunService, InstantiationType.Delayed);
