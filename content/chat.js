/* SideMark for Zotero — chat.js
 * AI 对话笔记: a multi-turn chat panel that replaces the note view.
 *  - entry: the "AI对话" toolbar button (core.js routes act='ai-chat' here)
 *  - context: the item's full-text markdown (prefers the MinerU conversion,
 *    .mineru.md) is attached to the system prompt, toggleable per chat
 *  - replies stream token-by-token (SSE) and render through the same
 *    marked/KaTeX/mermaid pipeline as note previews
 *  - "转为笔记" saves the transcript as <base>.对话.md and links it to the
 *    item, so it shows up in the note list like any other SideMark note
 * Depends on core.js (inst / _setChatMode) and ai.js (llmChatMessages,
 * pickFullText, readConfig, itemBaseName).
 */
/* global Zotero, IOUtils, PathUtils */
(function () {
	if (typeof window === 'undefined' || window.MDNotesChat) {
		return;
	}

	const HTML_NS = 'http://www.w3.org/1999/xhtml';
	const MAX_CTX_CHARS = 150000;  // full text hard cap (chars), same as deep read
	const MAX_LOG_CHARS = 200000;  // chat history cap before oldest turns are dropped
	const PAINT_MS = 120;          // stream repaint throttle

	function core() { return window.MDNotesCore || {}; }
	function ai() { return window.MDNotesAI || {}; }
	function R() { return window.MDNotesRenderer; }
	function log(msg, err) { try { core()._log('[chat] ' + msg, err); } catch (e) { /* ignore */ } }
	function setStatus(inst, msg) { try { core()._setStatus(inst, msg); } catch (e) { /* ignore */ } }

	const zh = (Zotero.locale || 'en').toLowerCase().startsWith('zh');
	const STR = zh ? {
		title: 'AI 对话',
		ctxLabel: '附带全文',
		ctxNone: '未找到 .mineru.md 全文 · 请先运行「AI笔记 → MinerU 转换」',
		placeholder: '输入问题，Enter 发送，Shift+Enter 换行…',
		send: '发送',
		stop: '停止',
		save: '转为笔记',
		clear: '清空',
		exit: '退出',
		close: '退出对话',
		thinking: '思考中…',
		emptyLog: '开始与本文对话吧。AI 默认携带 MinerU 转出的全文作为上下文，对话可通过「转为笔记」保存到本条目。',
		noItem: '未选中条目，无法对话',
		needKey: '未配置 LLM：请在 Zotero「编辑 → 设置 → SideMark」的 AI 分组填写 API Key 与模型名',
		nothingToSave: '没有可保存的对话内容',
		saved: '已保存：',
		updated: '已更新笔记：',
		saving: '保存中…',
		savedBtn: '✓ 已保存',
		saveFailed: '保存对话笔记失败：',
		cleared: '已清空当前对话',
		stopped: '（已停止）',
		you: '用户',
		assistant: 'AI',
		sendFailed: '发送失败'
	} : {
		title: 'AI Chat',
		ctxLabel: 'Attach full text',
		ctxNone: 'No .mineru.md yet — run "AI笔记 → MinerU conversion" first',
		placeholder: 'Ask anything — Enter to send, Shift+Enter for a newline…',
		send: 'Send',
		stop: 'Stop',
		save: 'Save as note',
		clear: 'Clear',
		exit: 'Exit',
		close: 'Exit chat',
		thinking: 'Thinking…',
		emptyLog: 'Start chatting about this paper. The MinerU full text is attached as context by default; use "Save as note" to keep the transcript on this item.',
		noItem: 'No item selected',
		needKey: 'LLM not configured: fill in the API key and model under Zotero "Edit → Settings → SideMark"',
		nothingToSave: 'Nothing to save yet',
		saved: 'Saved: ',
		updated: 'Updated: ',
		saving: 'Saving…',
		savedBtn: '✓ Saved',
		saveFailed: 'Saving transcript failed: ',
		cleared: 'Chat cleared',
		stopped: ' (stopped)',
		you: 'You',
		assistant: 'AI',
		sendFailed: 'Send failed'
	};

	const CHAT_SYSTEM = '你是协助阅读学术论文的中文研究助手。请基于提供的论文全文回答用户的问题：'
		+ '回答要具体、忠于原文，关键结论与数字注明出处（章节或表格）；全文没有依据的内容要明确说明「原文未提及」，不要编造。'
		+ '适当使用 Markdown 组织答案（标题、列表、表格）；行内公式用 $...$，独立公式用 $$...$$。';

	/* ---------------- per-item chat state ---------------- */

	function stateFor(inst) {
		if (!inst.chatByItem) inst.chatByItem = new Map();
		const id = inst.item ? inst.item.id : 0;
		let st = inst.chatByItem.get(id);
		if (!st) {
			st = { history: [], ctxPath: null, ctxName: '', ctxContent: null, savedPath: null, saving: false, busy: false, controller: null };
			inst.chatByItem.set(id, st);
		}
		return st;
	}

	function resolveTarget(inst) {
		let t = inst.item;
		if (t && t.isAttachment && t.isAttachment() && t.parentItemID) {
			t = Zotero.Items.get(t.parentItemID) || t;
		}
		return t;
	}

	function itemTitle(inst) {
		try { return (resolveTarget(inst) && resolveTarget(inst).getField('title')) || ''; }
		catch (e) { return ''; }
	}

	function trimHistory(st) {
		let total = 0;
		for (const m of st.history) total += m.content.length;
		while (total > MAX_LOG_CHARS && st.history.length > 2) {
			total -= st.history[0].content.length;
			st.history.shift();
		}
	}

	/* ---------------- DOM helpers ---------------- */

	function h(doc, tag, cls) {
		const el = doc.createElementNS(HTML_NS, tag);
		if (cls) el.className = cls;
		return el;
	}

	function msgEl(doc, role) {
		const wrap = h(doc, 'div', 'mdn-msg ' + (role === 'user' ? 'mdn-msg-user' : 'mdn-msg-ai'));
		const who = h(doc, 'div', 'mdn-msg-who');
		who.textContent = role === 'user' ? STR.you : STR.assistant;
		// .mdn-preview pulls in the whole markdown typography stack
		const body = h(doc, 'div', 'mdn-preview mdn-msg-body');
		wrap.append(who, body);
		return { wrap, body };
	}

	/* status line inside the chat panel — the note pane's own status bar is
	 * hidden while the toolbar content area is swapped for the chat, so
	 * feedback (save result, errors) must render here to be seen */
	function chatStatus(ui, msg, isErr) {
		if (!ui || !ui.els.statusLine) return;
		ui.els.statusLine.textContent = msg || '';
		ui.els.statusLine.classList.toggle('mdn-chat-status-err', !!isErr);
	}

	async function renderMarkdownInto(body, text, inst) {
		body.textContent = '';
		try {
			R().setHTML(body, R().render(text));
		}
		catch (e) {
			log('markdown render failed, showing plain text', e);
			body.textContent = text;
			return;
		}
		// links in a chrome document must never navigate the window: defer
		// them into data-mdn-ext and let the log's click handler launch them
		const logEl = body.closest('.mdn-chat-log');
		body.querySelectorAll('a[href]').forEach((a) => {
			a.setAttribute('data-mdn-ext', a.getAttribute('href'));
			a.removeAttribute('href');
			a.classList.add('mdn-link');
		});
		// resolve images against the full text folder so answers that embed
		// figures from the paper actually show them
		try {
			const st = inst.chatUi ? inst.chatUi.st : null;
			const dir = st && st.ctxPath ? PathUtils.parent(st.ctxPath) : '';
			if (dir) await R().hydrate(body, dir);
		}
		catch (e) { /* images are cosmetic here */ }
		try { await R().renderMermaid(body); }
		catch (e) { /* raw source stays visible */ }
		if (logEl) logEl.scrollTop = logEl.scrollHeight;
	}

	function autoGrow(input) {
		input.style.height = 'auto';
		input.style.height = Math.min(140, Math.max(44, input.scrollHeight)) + 'px';
	}

	/* ---------------- panel construction ---------------- */

	function buildPanel(inst) {
		const container = inst.els.chat;
		container.textContent = '';
		const doc = inst.doc;
		const st = stateFor(inst);
		const els = { st };

		const logEl = h(doc, 'div', 'mdn-chat-log');
		// deferred links (.mdn-link) open in the system browser
		logEl.addEventListener('click', (e) => {
			const link = e.target.closest ? e.target.closest('.mdn-link') : null;
			if (!link) return;
			const url = link.getAttribute('data-mdn-ext') || '';
			if (url) {
				try { Zotero.launchURL(url); } catch (err) { /* ignore */ }
			}
		});

		const inputRow = h(doc, 'div', 'mdn-chat-input-row');
		const input = h(doc, 'textarea', 'mdn-chat-input');
		input.placeholder = STR.placeholder;
		input.spellcheck = false;
		const send = h(doc, 'button', 'mdn-chat-send');
		send.textContent = STR.send;
		send.title = STR.send;
		inputRow.append(input, send);

		// single bottom row: context toggle left; clear / exit / save right.
		// (no separate chat header — the note toolbar above already shows the
		// file and carries the AI对话 toggle)
		const footRow = h(doc, 'div', 'mdn-chat-foot-row');
		const ctx = h(doc, 'label', 'mdn-chat-ctx');
		const ctxChk = doc.createElementNS(HTML_NS, 'input');
		ctxChk.type = 'checkbox';
		const ctxName = h(doc, 'span', 'mdn-chat-ctx-name');
		ctxName.textContent = STR.ctxNone;
		ctxChk.disabled = true;
		ctx.title = STR.ctxLabel;
		ctx.append(ctxChk, document.createTextNode(STR.ctxLabel + ' '), ctxName);
		const spacer = h(doc, 'span', 'mdn-chat-spacer');
		const btnClear = h(doc, 'button', 'mdn-chat-footbtn');
		btnClear.textContent = STR.clear;
		btnClear.title = STR.clear;
		const btnClose = h(doc, 'button', 'mdn-chat-footbtn');
		btnClose.textContent = STR.exit;
		btnClose.title = STR.close;
		const save = h(doc, 'button', 'mdn-chat-save');
		save.textContent = STR.save;
		save.title = STR.save;
		footRow.append(ctx, spacer, btnClear, btnClose, save);

		const statusLine = h(doc, 'div', 'mdn-chat-status');

		container.append(logEl, inputRow, footRow, statusLine);
		Object.assign(els, {
			log: logEl, input, send, save, ctxChk, ctxName, btnClear, btnClose, statusLine
		});
		inst.chatUi = { els, st };

		// events (the panel is plain HTML inside the plugin's own container;
		// nothing bubbles into core's [data-mdn-act] delegation)
		btnClose.addEventListener('click', () => close(inst));
		btnClear.addEventListener('click', () => {
			st.history = [];
			st.ctxContent = null;
			st.savedPath = null; // a fresh conversation saves to a fresh note
			renderLog(inst);
			setStatus(inst, STR.cleared);
			log('chat cleared item=' + (inst.item ? inst.item.id : 0));
		});
		send.addEventListener('click', () => {
			if (st.busy) {
				if (st.controller) st.controller.abort();
				return;
			}
			submit(inst);
		});
		save.addEventListener('click', () => saveTranscript(inst));
		input.addEventListener('keydown', (e) => {
			// isComposing / keyCode 229: Enter picked while an IME is converting
			// Chinese input must not send the message
			if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
				e.preventDefault();
				if (!st.busy) submit(inst);
			}
		});
		input.addEventListener('input', () => autoGrow(input));

		// pick the full text (async, cheap): only the MinerU conversion counts
		// as the paper's full text — an item without one gets a "convert
		// first" hint instead of an arbitrary note silently attached
		(async () => {
			try {
				const full = ai().pickFullText
					? await ai().pickFullText(inst, { mineruOnly: true })
					: null;
				if (inst.chatUi && inst.chatUi.st !== st) return; // panel rebuilt meanwhile
				if (full && full.path !== st.ctxPath) st.ctxContent = null;
				st.ctxPath = full ? full.path : null;
				st.ctxName = full ? full.name : '';
				ctxChk.disabled = !full;
				ctxChk.checked = !!full;
				ctxName.textContent = full ? full.name : STR.ctxNone;
				ctxName.title = full ? full.path : STR.ctxNone;
				ctxName.classList.toggle('mdn-chat-ctx-missing', !full);
			}
			catch (e) {
				log('pickFullText failed', e);
			}
		})();

		renderLog(inst);
		setTimeout(() => { try { input.focus(); } catch (e) { /* detached */ } }, 0);
		return els;
	}

	function renderLog(inst) {
		const ui = inst.chatUi;
		if (!ui) return;
		const logEl = ui.els.log;
		const st = ui.st;
		logEl.textContent = '';
		if (!st.history.length) {
			const empty = h(inst.doc, 'div', 'mdn-chat-empty');
			empty.textContent = STR.emptyLog;
			logEl.append(empty);
			return;
		}
		for (const m of st.history) {
			const { wrap, body } = msgEl(inst.doc, m.role === 'user' ? 'user' : 'ai');
			if (m.role === 'user') {
				body.textContent = m.content;
			}
			else {
				renderMarkdownInto(body, m.content, inst);
			}
			logEl.append(wrap);
		}
		logEl.scrollTop = logEl.scrollHeight;
	}

	/* ---------------- sending ---------------- */

	function setBusy(ui, busy) {
		ui.st.busy = busy;
		ui.els.send.textContent = busy ? STR.stop : STR.send;
		ui.els.send.classList.toggle('mdn-chat-stop', busy);
		ui.els.input.disabled = busy;
	}

	function submit(inst) {
		const ui = inst.chatUi;
		if (!ui) return;
		const text = ui.els.input.value.trim();
		if (!text) return;
		send(inst, text).catch((e) => log('send() crashed', e));
	}

	async function send(inst, text) {
		const ui = inst.chatUi;
		if (!ui || ui.st.busy) return;
		const st = ui.st;
		const { log: logEl, input } = ui.els;

		const cfg = ai().readConfig ? ai().readConfig() : null;
		if (!cfg || !cfg.aiApiKey || !cfg.aiModel) {
			setStatus(inst, '[AI] ' + STR.needKey);
			return;
		}
		if (!inst.item) {
			setStatus(inst, STR.noItem);
			return;
		}

		st.history.push({ role: 'user', content: text });
		trimHistory(st);
		const { wrap: uWrap, body: uBody } = msgEl(inst.doc, 'user');
		uBody.textContent = text;
		logEl.append(uWrap);

		input.value = '';
		autoGrow(input);

		const { wrap: aWrap, body: aBody } = msgEl(inst.doc, 'ai');
		aBody.classList.add('mdn-chat-pending');
		aBody.textContent = STR.thinking;
		logEl.append(aWrap);
		logEl.scrollTop = logEl.scrollHeight;

		// system prompt (+ full text when the checkbox is on)
		let system = CHAT_SYSTEM;
		if (ui.els.ctxChk.checked && st.ctxPath) {
			try {
				if (!st.ctxContent) {
					let md = await IOUtils.readUTF8(st.ctxPath);
					if (md.length > MAX_CTX_CHARS) {
						md = md.slice(0, MAX_CTX_CHARS)
							+ '\n\n> [SideMark] 全文过长，超出部分已被截断。';
					}
					st.ctxContent = md;
					log('ctx loaded ' + st.ctxName + ' (' + md.length + ' chars)');
				}
				system += '\n\n以下是当前文献《' + (itemTitle(inst) || '未命名') + '》的全文（来源：'
					+ st.ctxName + '）：\n\n' + st.ctxContent;
			}
			catch (e) {
				log('context read failed, continuing without full text', e);
			}
		}

		setBusy(ui, true);
		const controller = new AbortController();
		st.controller = controller;
		let painted = '';
		let lastPaint = 0;

		try {
			const reply = await ai().llmChatMessages({
				system,
				messages: st.history,
				temperature: 0.4,
				signal: controller.signal,
				onDelta: (full) => {
					painted = full;
					const now = Date.now();
					if (now - lastPaint < PAINT_MS) return;
					lastPaint = now;
					aBody.textContent = full;
					logEl.scrollTop = logEl.scrollHeight;
				}
			});
			st.history.push({ role: 'assistant', content: reply });
			trimHistory(st);
			aBody.classList.remove('mdn-chat-pending');
			await renderMarkdownInto(aBody, reply, inst);
			logEl.scrollTop = logEl.scrollHeight;
			log('chat reply ' + reply.length + ' chars, turns=' + Math.floor(st.history.length / 2));
		}
		catch (e) {
			aBody.classList.remove('mdn-chat-pending');
			// drop the dangling user turn so the next send starts clean
			if (st.history.length && st.history[st.history.length - 1].role === 'user') {
				st.history.pop();
			}
			if (e && e.aborted) {
				aBody.classList.add('mdn-chat-pending');
				aBody.textContent = (painted ? painted + '\n\n' : '') + STR.stopped;
			}
			else {
				log('send failed', e);
				aBody.classList.add('mdn-chat-error');
				aBody.textContent = '[' + STR.sendFailed + '] ' + (e && e.message ? e.message : e);
				setStatus(inst, '[AI] ' + STR.sendFailed + '：' + (e && e.message ? e.message : e));
			}
		}
		finally {
			st.controller = null;
			if (inst.chatUi === ui) setBusy(ui, false);
		}
	}

	/* ---------------- transcript -> MD note ---------------- */

	async function saveTranscript(inst) {
		const ui = inst.chatUi;
		if (!ui) return;
		const st = ui.st;
		if (st.saving) return; // double-click guard
		const turns = st.history.filter((m) => m.content && m.content.trim());
		if (!turns.length) {
			chatStatus(ui, '[AI] ' + STR.nothingToSave, true);
			return;
		}
		if (!inst.item) {
			chatStatus(ui, '[AI] ' + STR.noItem, true);
			return;
		}
		const btn = ui.els.save;
		const prevLabel = btn.textContent;
		st.saving = true;
		btn.disabled = true;
		btn.textContent = STR.saving;
		chatStatus(ui, '');
		try {
			const target = resolveTarget(inst);
			const base = ai().itemBaseName ? await ai().itemBaseName(inst.item) : 'chat';
			const dir = PathUtils.join(core().getFolder(), base);
			await IOUtils.makeDirectory(dir, { ignoreExisting: true });
			// saving the same conversation again updates the same note instead
			// of piling up .对话-2.md / .对话-3.md copies; a cleared conversation
			// (savedPath reset) starts a fresh file
			let file = st.savedPath;
			const updated = !!(file && await IOUtils.exists(file));
			if (!updated) {
				file = PathUtils.join(dir, base + '.对话.md');
				let n = 2;
				while (await IOUtils.exists(file)) {
					file = PathUtils.join(dir, base + '.对话-' + n + '.md');
					n++;
				}
			}

			const title = itemTitle(inst) || base;
			const date = new Date();
			const stamp = date.getFullYear() + '-'
				+ ('0' + (date.getMonth() + 1)).slice(-2) + '-' + ('0' + date.getDate()).slice(-2)
				+ ' ' + ('0' + date.getHours()).slice(-2) + ':' + ('0' + date.getMinutes()).slice(-2);
			let selectLink = '';
			let model = '';
			try { model = ai().readConfig().aiModel || ''; } catch (e) { /* ignore */ }
			try { selectLink = core().renderTemplate('{{selectLink}}', target); } catch (e) { /* ignore */ }

			const lines = [];
			lines.push('---');
			lines.push('title: "AI 对话：' + String(title).replace(/"/g, "'") + '"');
			lines.push('tags: [AI对话]');
			lines.push('citekey: ' + base);
			lines.push('model: ' + (model || 'unknown'));
			lines.push('created: ' + stamp);
			if (selectLink) lines.push('zotero: "' + selectLink + '"');
			// record the context only when a real full text is attached
			// (ctxName holds the "convert first" hint otherwise)
			if (ui.els.ctxChk.checked && ui.st.ctxPath) lines.push('context: ' + ui.st.ctxName);
			lines.push('---');
			lines.push('');
			lines.push('# AI 对话：' + title);
			lines.push('');
			lines.push('> ' + stamp + ' · ' + (model || '') + (ui.st.ctxName ? ' · 全文：' + ui.st.ctxName : ''));
			lines.push('');
			for (const m of turns) {
				lines.push('## ' + (m.role === 'user' ? STR.you : STR.assistant));
				lines.push('');
				lines.push(m.content);
				lines.push('');
			}
			const md = lines.join('\n');
			await IOUtils.writeUTF8(file, md);
			// (re-)link only when the item does not carry this file yet — an
			// update of an already attached note must not duplicate attachments
			const linked = (inst.notes || []).some((n) => n.path === file);
			if (!linked) {
				const att = await core()._attachNote(inst.item, file);
				log('transcript attached ' + (att && att.id) + ' -> ' + file);
				await inst.refresh();
			}
			st.savedPath = file;
			chatStatus(ui, '[AI] ' + (updated ? STR.updated : STR.saved) + PathUtils.filename(file));
			btn.textContent = STR.savedBtn;
			setTimeout(() => {
				if (inst.chatUi === ui) {
					btn.textContent = prevLabel;
					btn.disabled = false;
				}
			}, 1600);
		}
		catch (e) {
			log('saveTranscript failed', e);
			chatStatus(ui, '[AI] ' + STR.saveFailed + (e && e.message ? e.message : e), true);
			btn.textContent = prevLabel;
			btn.disabled = false;
		}
		finally {
			st.saving = false;
		}
	}

	/* ---------------- entry points ---------------- */

	function open(inst) {
		if (!inst.els || !inst.els.chat) return;
		if (!inst.item) {
			// build a minimal panel so the user sees why nothing can happen
			buildPanel(inst);
			const empty = h(inst.doc, 'div', 'mdn-chat-empty');
			empty.textContent = STR.noItem;
			inst.chatUi.els.log.append(empty);
			return;
		}
		buildPanel(inst);
	}

	function close(inst) {
		if (inst.chatUi && inst.chatUi.st.controller) {
			try { inst.chatUi.st.controller.abort(); } catch (e) { /* ignore */ }
		}
		inst.chatUi = null;
		if (inst.els && inst.els.chat) inst.els.chat.textContent = '';
		core()._setChatMode(inst, false);
		log('chat closed item=' + (inst.item ? inst.item.id : 0));
	}

	function toggle(inst) {
		if (inst.chatMode) {
			close(inst);
			return;
		}
		core()._setChatMode(inst, true);
		open(inst);
		log('chat opened kind=' + inst.kind + ' item=' + (inst.item ? inst.item.id : 0));
	}

	/* core.js calls this after the item under an open chat changed */
	function onItemChanged(inst) {
		if (!inst.chatMode) return;
		open(inst);
	}

	window.MDNotesChat = { toggle, close, onItemChanged };
})();
