/* SideMark — preferences pane enhancements.
 *
 * Labels are hard-coded (Chinese) in preferences.xhtml so the pane always
 * renders even if this script fails to load; values are bound declaratively
 * via the `preference` attribute, which Zotero activates on insertion
 * (Zotero.PreferencePanes docs: the src is loaded as an XHTML *fragment*
 * with XUL as the default namespace — no XML declaration / PIs allowed).
 *
 * This script only adds: English labels on non-Chinese locales, and the
 * folder browse button.
 */
var MDNotesPrefs = {
	EN: {
		'mdn-pref-h-general': 'General',
		'mdn-pref-h-editor': 'Editor',
		'mdn-pref-h-mineru': 'MinerU',
		'mdn-pref-h-ai': 'AI (translation & deep-read)',
		'mdn-pref-h-template': 'New note template',
		'mdn-pref-l-folder': 'Notes folder',
		'mdn-pref-l-filename': 'Filename template',
		'mdn-pref-l-fontsize': 'Font size (px)',
		'mdn-pref-l-minerukey': 'MinerU API Key',
		'mdn-pref-l-aibase': 'LLM API Base',
		'mdn-pref-l-aimodel': 'LLM model',
		'mdn-pref-l-aikey': 'LLM API Key',
		'mdn-pref-hint-folder': 'Leave empty to use <Zotero data dir>/MdNotes. May point into an Obsidian vault.',
		'mdn-pref-hint-mineru': 'Required for the "MinerU: convert this PDF to MD note" action. Get a key at mineru.net.',
		'mdn-pref-hint-ai': 'Required for "Translate note" and "AI deep-read". Any OpenAI-compatible endpoint works (DeepSeek / OpenAI / local models).',
		'mdn-pref-hint-aibase': 'e.g. https://api.deepseek.com — defaults to DeepSeek when left empty.',
		'mdn-pref-hint-aimodel': 'e.g. deepseek-chat / gpt-4o-mini',
		'mdn-pref-hint-aikey': 'The actions stay disabled until configured; you will be prompted to fill this in.',
		'mdn-pref-reader-pane': 'Open a separate notes pane in the reader',
		'mdn-pref-reader-hint': 'Reopen the PDF to apply. For PDFs attached to a parent item, you can also use Markdown Notes in the reader’s context pane.',
		'mdn-pref-split': 'Show split live preview while editing',
		'mdn-pref-browse': 'Browse…'
	},

	isZh() {
		return (Zotero.locale || 'en').toLowerCase().startsWith('zh');
	},

	applyLocale() {
		if (this.isZh()) return;
		for (const [id, text] of Object.entries(this.EN)) {
			const el = document.getElementById(id);
			if (!el) continue;
			if (el.tagName === 'label' || el.tagName === 'checkbox' || el.tagName === 'button') {
				el.setAttribute('value', text);
				el.setAttribute('label', text);
			}
			else {
				el.textContent = text;
			}
		}
	},

	init() {
		this.applyLocale();
		const browse = document.getElementById('mdn-pref-folder-browse');
		const folder = document.getElementById('mdn-pref-folder');
		if (!browse || !folder) return;
		browse.addEventListener('command', async () => {
			const Cc = Components.classes, Ci = Components.interfaces;
			const fp = Cc['@mozilla.org/filepicker;1'].createInstance(Ci.nsIFilePicker);
			fp.init(window, this.isZh() ? '选择笔记文件夹' : 'Choose notes folder', Ci.nsIFilePicker.modeGetFolder);
			const res = await new Promise((resolve) => fp.open((r) => resolve(r)));
			if (res === Ci.nsIFilePicker.returnOK && fp.file) {
				folder.value = fp.file.path;
				folder.setAttribute('preference', 'extensions.zotero.mdnotes.folder');
				try {
					Zotero.Prefs.set('extensions.zotero.mdnotes.folder', fp.file.path, true);
				}
				catch (e) { /* the bound preference observer may also write it */ }
			}
		});
	}
};

function __mdnPrefsLog(msg) {
	// visible via Zotero's debug output / error console — proves the pane
	// document parsed and its scripts ran
	try {
		Zotero.logError('[SideMark prefs] ' + msg);
	}
	catch (e) { /* logging must never throw */ }
}

try {
	const pane = document.getElementById('sidemark-preferences-pane');
	const bound = document.querySelectorAll('[preference]').length;
	__mdnPrefsLog('script loaded; pane element=' + !!pane + '; bound inputs=' + bound);
}
catch (e) {
	__mdnPrefsLog('probe failed: ' + (e && e.message || e));
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', () => { MDNotesPrefs.init(); __mdnPrefsLog('init via DOMContentLoaded'); }, { once: true });
}
else {
	setTimeout(() => { MDNotesPrefs.init(); __mdnPrefsLog('init via timeout'); }, 0);
}
