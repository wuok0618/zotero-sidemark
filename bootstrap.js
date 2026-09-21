/* SideMark for Zotero — bootstrap.js
 * Plugin lifecycle for Zotero 7+. Registers:
 *  - a "mdnotes" chrome namespace
 *  - a custom item pane section (visible in library and PDF reader tabs)
 *  - a preferences pane
 * Section body skeleton lives in BODY_XHTML; behavior lives in content/core.js
 * (loaded into the main window) and rendering in content/renderer.js.
 */
/* global Zotero, Services, Components */

var chromeHandle;

var MDNotesAddon = {
	id: 'md-notes@wuok.dev',
	paneID: 'mdnotes-pane',
	rootURI: null,
	version: null
};

var BODY_XHTML = `
<linkset>
  <html:link rel="localization" href="mdnotes.ftl"></html:link>
  <html:link rel="stylesheet" href="chrome://mdnotes/content/section.css"></html:link>
</linkset>`;

var MDNotesLogBuffer = [];

function log(msg) {
	try {
		Zotero.debug('[SideMark] ' + msg);
		MDNotesLogBuffer.push(new Date().toISOString().slice(11, 23) + '  ' + msg);
		// synchronous XPCOM write — zero dependencies on Zotero async APIs
		const data = MDNotesLogBuffer.join('\n') + '\n';
		const file = Components.classes['@mozilla.org/file/local;1']
			.createInstance(Components.interfaces.nsIFile);
		file.initWithPath(Zotero.DataDirectory.dir + '\\mdnotes-debug.log');
		const stream = Components.classes['@mozilla.org/network/file-output-stream;1']
			.createInstance(Components.interfaces.nsIFileOutputStream);
		stream.init(file, 0x02 | 0x08 | 0x20, -1, 0); // WRITE | CREATE | TRUNCATE
		stream.write(data, data.length);
		stream.close();
	} catch (e) { /* logging must never throw */ }
}

function logError(msg, err) {
	let detail = err;
	if (err && err.name) {
		detail = err.name + ': ' + err.message + ' | ' + (err.stack || '');
	}
	log(msg + ' :: ' + detail);
}

function core() {
	const win = Zotero.getMainWindow();
	return win ? win.MDNotesCore : null;
}

function loadIntoWindow(win) {
	if (!win || win.MDNotesCore) return;
	const rootURI = MDNotesAddon.rootURI;
	try {
		Services.scriptloader.loadSubScript(rootURI + 'content/vendor/marked.min.js', win);
		Services.scriptloader.loadSubScript(rootURI + 'content/vendor/katex.min.js', win);
		Services.scriptloader.loadSubScript(rootURI + 'content/vendor/highlight.min.js', win);
		Services.scriptloader.loadSubScript(rootURI + 'content/renderer.js', win);
		Services.scriptloader.loadSubScript(rootURI + 'content/core.js', win);
		Services.scriptloader.loadSubScript(rootURI + 'content/ai.js', win);
		Services.scriptloader.loadSubScript(rootURI + 'content/chat.js', win);
		win.MDNotesCore.onWindowLoaded && win.MDNotesCore.onWindowLoaded();

		// inject stylesheets at the window level so both the item-pane section
		// and the reader pane are guaranteed to be styled
		const links = [
			'content/vendor/katex.min.css',
			'content/vendor/hljs-theme.css',
			'content/section.css'
		];
		for (const suffix of links) {
			if (!win.document.querySelector('link[href$="' + suffix + '"]')) {
				const link = win.document.createElementNS(
					'http://www.w3.org/1999/xhtml', 'link'
				);
				link.rel = 'stylesheet';
				link.href = 'chrome://mdnotes/' + suffix;
				win.document.documentElement.appendChild(link);
			}
		}
		log('globals: marked=' + !!win.marked + ' katex=' + !!win.katex + ' hljs=' + !!win.hljs
			+ ' renderer=' + !!win.MDNotesRenderer + ' core=' + !!win.MDNotesCore);
		log('loaded into main window');
	} catch (e) {
		logError('loadIntoWindow FAILED', e);
	}
}

async function startup({ id, version, rootURI }, reason) {
	log('startup begin (v' + version + ', reason ' + reason + ')');
	try {
		await Zotero.initializationPromise;
		MDNotesAddon.rootURI = rootURI;
		MDNotesAddon.version = version;

		// chrome://mdnotes/content/... namespace
		const aomStartup = Components.classes['@mozilla.org/addons/addon-manager-startup;1']
			.getService(Components.interfaces.amIAddonManagerStartup);
		const manifestURI = Services.io.newURI(rootURI + 'manifest.json');
		chromeHandle = aomStartup.registerChrome(manifestURI, [
			['content', 'mdnotes', rootURI + 'content/']
		]);
		log('chrome registered');

		const win = Zotero.getMainWindow();
		if (win) loadIntoWindow(win);
		else log('no main window yet; deferring to onMainWindowLoad');

		registerSection();
		registerPrefs(rootURI);
		log('startup complete');
	} catch (e) {
		logError('startup FAILED', e);
	}
}

function onMainWindowLoad({ window }) {
	loadIntoWindow(window);
}

function registerSection() {
	if (!Zotero.ItemPaneManager) {
		return;
	}
	const res = Zotero.ItemPaneManager.registerSection({
		paneID: MDNotesAddon.paneID,
		pluginID: MDNotesAddon.id,
		header: {
			l10nID: 'mdnotes-pane-header',
			icon: 'chrome://mdnotes/content/icons/mdnotes-16.svg',
			darkIcon: 'chrome://mdnotes/content/icons/mdnotes-16.svg'
		},
		sidenav: {
			l10nID: 'mdnotes-pane-sidenav',
			icon: 'chrome://mdnotes/content/icons/mdnotes-20.svg',
			darkIcon: 'chrome://mdnotes/content/icons/mdnotes-20.svg'
		},
		bodyXHTML: BODY_XHTML,
		onInit: (props) => { const c = core(); if (c) c.init(props); },
		onDestroy: (props) => { const c = core(); if (c) c.destroy(props); },
		onItemChange: (props) => { const c = core(); if (c) c.itemChange(props); },
		onRender: (props) => { const c = core(); if (c) c.render(props); },
		onAsyncRender: async (props) => { const c = core(); if (c) await c.asyncRender(props); },
		onToggle: async (props) => { const c = core(); if (c) await c.toggle(props); },
		sectionButtons: [
			{
				type: 'mdnotes-new',
				icon: 'chrome://mdnotes/content/icons/new-16.svg',
				l10nID: 'mdnotes-button-new',
				onClick: (props) => { const c = core(); if (c) c.newNote(props); }
			},
			{
				type: 'mdnotes-attach',
				icon: 'chrome://mdnotes/content/icons/attach-16.svg',
				l10nID: 'mdnotes-button-attach',
				onClick: (props) => { const c = core(); if (c) c.attach(props); }
			},
			{
				type: 'mdnotes-refresh',
				icon: 'chrome://mdnotes/content/icons/refresh-16.svg',
				l10nID: 'mdnotes-button-refresh',
				onClick: (props) => { const c = core(); if (c) c.refreshList(props); }
			}
		]
	});
	if (res) {
		log('section registered: ' + res);
	}
	else {
		log('section registration FAILED (returned false)');
	}
}

function registerPrefs(rootURI) {
	if (!Zotero.PreferencePanes) return;
	const isZh = (Zotero.locale || 'en').toLowerCase().startsWith('zh');
	Zotero.PreferencePanes.register({
		pluginID: MDNotesAddon.id,
		id: 'sidemark-preferences',
		src: rootURI + 'content/preferences.xhtml',
		scripts: [rootURI + 'content/preferences.js'],
		label: 'SideMark',
		image: rootURI + 'content/icons/mdnotes-48.png'
	});
}

function onPrefsEvent(type, data) { /* reserved */ }

function shutdown({ id }, reason) {
	if (reason === 2 || reason === 'APP_SHUTDOWN') {
		return;
	}
	// Zotero 9 removed Zotero.getWindows(); getMainWindows() is the supported API
	const wins = (Zotero.getMainWindows && Zotero.getMainWindows())
		|| (Zotero.getWindows && Zotero.getWindows())
		|| [];
	for (const w of wins) {
		if (w.MDNotesWindow) {
			try { w.close(); } catch (e) { /* ignore */ }
		}
	}
	const win = Zotero.getMainWindow();
	if (win) {
		delete win.MDNotesCore;
		delete win.MDNotesRenderer;
	}
	if (chromeHandle) {
		chromeHandle.destruct();
		chromeHandle = null;
	}
}

function install(data, reason) { }

function uninstall(data, reason) { }
