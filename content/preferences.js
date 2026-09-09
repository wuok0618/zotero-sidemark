/* SideMark — preferences pane logic */
/* global Zotero, Services, Cc, Ci, MDNotesPrefs */
var MDNotesPrefs = {
	_p: 'extensions.zotero.mdnotes.',

	get _zh() {
		return (Zotero.locale || 'en').toLowerCase().startsWith('zh');
	},

	getStr(name, fallback) {
		try { return Services.prefs.getStringPref(this._p + name, fallback || ''); }
		catch (e) { return fallback || ''; }
	},
	setStr(name, value) {
		Services.prefs.setStringPref(this._p + name, String(value));
	},
	getBool(name, fallback) {
		try { return Services.prefs.getBoolPref(this._p + name, fallback); }
		catch (e) { return fallback; }
	},
	setBool(name, value) {
		Services.prefs.setBoolPref(this._p + name, !!value);
	},
	getInt(name, fallback) {
		try { return Services.prefs.getIntPref(this._p + name, fallback); }
		catch (e) { return fallback; }
	},
	setInt(name, value) {
		Services.prefs.setIntPref(this._p + name, parseInt(value, 10) || fallback || 0);
	},

	init() {
		const zh = this._zh;
		const $ = (id) => document.getElementById(id);
		$('mdn-pref-general').textContent = zh ? '通用' : 'General';
		$('mdn-pref-folder-label').textContent = zh ? '笔记文件夹' : 'Notes folder';
		$('mdn-pref-folder-browse').label = zh ? '浏览…' : 'Browse…';
		$('mdn-pref-folder-hint').className = 'mdn-hint';
		$('mdn-pref-folder-hint').textContent = zh
			? '留空则使用 Zotero 数据目录下的 MdNotes 文件夹。可指向 Obsidian vault 子目录。'
			: 'Leave empty to use <Zotero data dir>/MdNotes. May point into an Obsidian vault.';
		$('mdn-pref-filename-label').textContent = zh ? '文件名模板' : 'Filename template';
		$('mdn-pref-filename-hint').textContent = '{{title}} {{year}} {{citekey}} {{itemKey}}';
		$('mdn-pref-split').label = zh ? '编辑时显示分屏实时预览' : 'Show split live preview while editing';
		$('mdn-pref-editor').textContent = zh ? '编辑器' : 'Editor';
		$('mdn-pref-fontsize-label').textContent = zh ? '字号 (px)' : 'Font size (px)';
		$('mdn-pref-template').textContent = zh ? '新笔记模板' : 'New note template';
		$('mdn-pref-template-hint').textContent =
			'{{title}} {{creators}} {{year}} {{citekey}} {{doi}} {{itemKey}} {{selectLink}} {{date}}';

		const folder = $('mdn-pref-folder');
		const filename = $('mdn-pref-filename');
		const split = $('mdn-pref-split');
		const fontSize = $('mdn-pref-fontsize');
		const noteTemplate = $('mdn-pref-notetemplate');

		folder.value = this.getStr('folder', '');
		filename.value = this.getStr('filenameTemplate', '{{title}}.md');
		split.checked = this.getBool('splitPreview', true);
		fontSize.value = this.getInt('fontSize', 12);
		noteTemplate.value = this.getStr('noteTemplate', '');

		folder.addEventListener('change', () => this.setStr('folder', folder.value.trim()));
		filename.addEventListener('change', () => this.setStr('filenameTemplate', filename.value));
		split.addEventListener('command', () => this.setBool('splitPreview', split.checked));
		fontSize.addEventListener('change', () => this.setInt('fontSize', fontSize.value));
		noteTemplate.addEventListener('change', () => this.setStr('noteTemplate', noteTemplate.value));

		$('mdn-pref-folder-browse').addEventListener('command', async () => {
			const fp = Cc['@mozilla.org/filepicker;1'].createInstance(Ci.nsIFilePicker);
			fp.init(window, zh ? '选择笔记文件夹' : 'Choose notes folder', Ci.nsIFilePicker.modeGetFolder);
			const result = await new Promise((resolve) => fp.open((res) => resolve(res)));
			if (result === Ci.nsIFilePicker.returnOK && fp.file) {
				folder.value = fp.file.path;
				this.setStr('folder', fp.file.path);
			}
		});
	}
};
