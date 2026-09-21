/* MD Notes for Zotero — ai.js
 * Optional AI layer: online MinerU PDF→Markdown conversion, LLM translation
 * (Chinese / bilingual) and deep-read report generation.
 *
 * Credentials are configured in Zotero「编辑→设置→SideMark」under the
 * MinerU / AI groups (extensions.zotero.mdnotes.mineruApiKey,
 * .aiApiBase / .aiApiKey / .aiModel — OpenAI-compatible chat completions,
 * e.g. DeepSeek). All fields default to empty.
 */
/* global Zotero, Services, IOUtils, PathUtils, Components, Cc, Ci */
(function () {
	if (typeof window === 'undefined' || window.MDNotesAI) {
		return;
	}

	const XUL_NS = 'http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul';
	const HTML_NS = 'http://www.w3.org/1999/xhtml';
	const MINERU_BASE = 'https://mineru.net/api/v4';
	const MINERU_POLL_MS = 3000;
	const MINERU_MAX_POLLS = 400; // ~20 min
	const LLM_TIMEOUT_MS = 600000;
	const CHUNK_CHARS = 6000;
	const BLOCK_SEP = '<<<MDN>>>';
	const MAX_DEEPREAD_CHARS = 150000;

	function core() {
		return window.MDNotesCore || {};
	}
	function log(msg, err) {
		try { core()._log('[ai] ' + msg, err); }
		catch (e) { /* never throw from logging */ }
	}
	function setStatus(inst, msg) {
		try { if (core()._setStatus) core()._setStatus(inst, msg); } catch (e) { /* ignore */ }
	}

	function ownPref(key, fallback) {
		try {
			const v = Zotero.Prefs.get('extensions.zotero.mdnotes.' + key, true);
			return (v === undefined || v === null || String(v) === '') ? fallback : v;
		}
		catch (e) {
			return fallback;
		}
	}

	function readConfig() {
		return {
			mineruApiKey: String(ownPref('mineruApiKey', '')).trim(),
			aiApiBase: (String(ownPref('aiApiBase', '')).trim() || 'https://api.deepseek.com').replace(/\/+$/, ''),
			aiApiKey: String(ownPref('aiApiKey', '')).trim(),
			aiModel: String(ownPref('aiModel', '')).trim(),
			aiMaxOutputTokens: Number(ownPref('aiMaxOutputTokens', 0)) || 0
		};
	}

	function requireMineruKey(cfg) {
		if (!cfg.mineruApiKey) {
			throw new Error('未配置 MinerU API Key：请在 Zotero「编辑→设置→SideMark」的 MinerU 分组中填写（mineru.net 可免费申请）');
		}
	}

	function requireLLM(cfg) {
		if (!cfg.aiApiKey) {
			throw new Error('未配置 LLM API Key：请在 Zotero「编辑→设置→SideMark」的 AI 分组中填写');
		}
		if (!cfg.aiModel) {
			throw new Error('未配置模型名称：请在 Zotero「编辑→设置→SideMark」的 AI 分组中填写（如 deepseek-chat）');
		}
	}

	/* ---------- small helpers ---------- */

	function nsFile(path) {
		const f = Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile);
		f.initWithPath(path);
		return f;
	}

	function sanitizeFilename(name) {
		return String(name || '')
			.replace(/[\\/:*?"<>|]/g, '')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 60) || 'note';
	}

	async function itemBaseName(item) {
		let target = item;
		// reader tabs resolve to the attachment item — name after the parent
		if (target.isAttachment && target.isAttachment() && target.parentItemID) {
			const parent = Zotero.Items.get(target.parentItemID);
			if (parent) target = parent;
		}
		let base = '';
		try { base = target.getField('citationKey') || ''; } catch (e) { /* not all items have it */ }
		if (!base) {
			try { base = target.getField('title') || ''; } catch (e2) { base = ''; }
		}
		if (!base) base = 'paper';
		return sanitizeFilename(base);
	}

	function findPDFAttachment(item) {
		let target = item;
		if (target.isAttachment && target.isAttachment()) {
			target = target.parentItem || target;
		}
		if (!target || !target.getAttachments) return null;
		const ids = target.getAttachments(false) || [];
		const pdfs = [];
		for (const id of ids) {
			const att = Zotero.Items.get(id);
			if (att && att.isAttachment && att.isAttachment()
				&& (att.attachmentContentType === 'application/pdf'
					|| /\.pdf$/i.test(att.attachmentFilename || ''))) {
				pdfs.push(att);
			}
		}
		if (!pdfs.length) return null;
		// prefer the first PDF (Zotero order is stable)
		return pdfs[0];
	}

	async function fetchJSON(url, options) {
		const res = await fetch(url, options);
		let payload = null;
		try { payload = await res.json(); }
		catch (e) {
			throw new Error('MinerU 返回了无效响应（HTTP ' + res.status + '）');
		}
		if (payload && (payload.code === 'A0202' || payload.code === 'A0211')) {
			throw new Error('MinerU API Token 无效或已过期，请在 Zotero「编辑→设置→SideMark」中检查');
		}
		if (!res.ok) {
			const suffix = payload && payload.msg ? ': ' + payload.msg : '';
			throw new Error('MinerU 请求失败（HTTP ' + res.status + suffix + '）');
		}
		if (!payload || payload.code !== 0) {
			throw new Error('MinerU API 错误 ' + (payload && payload.code) + (payload && payload.msg ? ': ' + payload.msg : ''));
		}
		return payload;
	}

	/* ---------- MinerU conversion ---------- */

	async function extractZipEntries(zipPath, mdOutPath, imagesDir) {
		const zipReader = Cc['@mozilla.org/libjar/zip-reader;1']
			.createInstance(Ci.nsIZipReader);
		zipReader.open(nsFile(zipPath));
		try {
			const names = [];
			const en = zipReader.findEntries('*');
			while (en.hasMore()) names.push(en.getNext());
			let foundMD = false;
			for (const raw of names) {
				const name = String(raw).replace(/\\/g, '/');
				if (name.endsWith('/')) continue;
				const lower = name.toLowerCase();
				if (/(^|\/)full\.md$/.test(lower)) {
					if (foundMD) continue; // keep the first full.md
					const tmpMD = PathUtils.join(PathUtils.tempDir, 'mdnotes-mineru-' + Date.now() + '.md');
					zipReader.extract(String(raw), nsFile(tmpMD));
					const text = await IOUtils.readUTF8(tmpMD);
					await IOUtils.remove(tmpMD);
					await IOUtils.writeUTF8(mdOutPath, text);
					foundMD = true;
					continue;
				}
				if (/(^|\/)images\//.test(lower) || /\.(jpg|jpeg|png|webp|gif)$/i.test(lower)) {
					if (name.includes('..')) continue;
					const rel = name.slice(name.indexOf('/') + 1); // strip leading dir
					const outPath = PathUtils.join(imagesDir, ...rel.split('/'));
					await IOUtils.makeDirectory(PathUtils.parent(outPath), { ignoreExisting: true });
					zipReader.extract(String(raw), nsFile(outPath));
				}
			}
			if (!foundMD) throw new Error('MinerU 结果压缩包中没有找到 full.md');
		}
		finally {
			zipReader.close();
		}
	}

	async function mineruConvert(inst) {
		const cfg = readConfig();
		requireMineruKey(cfg);
		if (!inst.item) throw new Error('请先选中一个文献条目');

		const att = findPDFAttachment(inst.item);
		if (!att) throw new Error('该条目下没有找到 PDF 附件');
		const pdfPath = await att.getFilePathAsync();
		if (!pdfPath) throw new Error('PDF 附件文件不可用');
		const bytes = await IOUtils.read(pdfPath);
		const pdfName = (att.attachmentFilename
			|| PathUtils.filename(pdfPath)
			|| 'paper.pdf').replace(/[\\/:*?"<>|]/g, '_');

		const base = await itemBaseName(inst.item);
		const dir = PathUtils.join(core()._getFolder ? core()._getFolder() : PathUtils.join(Zotero.DataDirectory.dir, 'MdNotes'), base);
		await IOUtils.makeDirectory(dir, { ignoreExisting: true });
		const mdPath = PathUtils.join(dir, base + '.mineru.md');
		const imagesDir = PathUtils.join(dir, 'images');

		// idempotent: a previous successful conversion is reused (MinerU quota)
		if (await IOUtils.exists(mdPath)) {
			setStatus(inst, 'MinerU：已有转换结果，直接挂载…');
			const att0 = await core()._attachNote(inst.item, mdPath);
			log('mineru reused existing output, attached ' + (att0 && att0.id));
			await inst.refresh();
			if (core()._openNote) await core()._openNote(inst, { path: mdPath });
			return mdPath;
		}

		setStatus(inst, 'MinerU：申请上传地址…');
		const dataID = 'mdnotes-' + inst.item.id + '-' + Date.now();
		const batch = await fetchJSON(MINERU_BASE + '/file-urls/batch', {
			method: 'POST',
			headers: {
				Authorization: 'Bearer ' + cfg.mineruApiKey,
				'Content-Type': 'application/json'
			},
			body: JSON.stringify({
				files: [{ name: pdfName, data_id: dataID, is_ocr: true }],
				model_version: 'vlm',
				enable_formula: true,
				enable_table: true
			})
		});
		const batchID = batch.data && batch.data.batch_id;
		const uploadURL = batch.data && batch.data.file_urls && batch.data.file_urls[0];
		if (!batchID || !uploadURL) throw new Error('MinerU 未返回上传地址');

		setStatus(inst, 'MinerU：上传 PDF（' + Math.round(bytes.length / 1024) + ' KB）…');
		// NOTE: the pre-signed URL signs the request WITHOUT a Content-Type
		// header — adding one makes OSS reject the upload with 403
		const upRes = await fetch(uploadURL, {
			method: 'PUT',
			body: bytes
		});
		if (!upRes.ok) {
			const t = await upRes.text().catch(() => '');
			throw new Error('PDF 上传失败（HTTP ' + upRes.status + '）' + (t ? ' ' + t.slice(0, 200) : ''));
		}

		let done = null;
		for (let attempt = 0; attempt < MINERU_MAX_POLLS; attempt++) {
			await new Promise((r) => setTimeout(r, MINERU_POLL_MS));
			let payload;
			try {
				payload = await fetchJSON(MINERU_BASE + '/extract-results/batch/' + encodeURIComponent(batchID), {
					headers: { Authorization: 'Bearer ' + cfg.mineruApiKey }
				});
			}
			catch (e) {
				log('poll error (will retry): ' + (e && e.message));
				continue;
			}
			const results = (payload.data && payload.data.extract_result) || [];
			const result = results.find((r) => r.data_id === dataID)
				|| results.find((r) => r.file_name === pdfName)
				|| (results.length === 1 ? results[0] : null);
			if (result && result.state === 'failed') {
				throw new Error('MinerU 解析失败：' + (result.err_msg || '未知错误'));
			}
			if (result && result.state === 'done' && result.full_zip_url) {
				done = result;
				break;
			}
			if (result && result.state === 'running' && result.extract_progress) {
				const ex = Number(result.extract_progress.extracted_pages);
				const total = Number(result.extract_progress.total_pages);
				if (Number.isFinite(ex) && Number.isFinite(total) && total > 0) {
					setStatus(inst, 'MinerU：解析中 ' + Math.round(100 * ex / total) + '%（' + ex + '/' + total + ' 页）');
					continue;
				}
			}
			if (attempt % 4 === 3) setStatus(inst, 'MinerU：排队/解析中…');
		}
		if (!done) throw new Error('MinerU 解析超时，请稍后重试');

		setStatus(inst, 'MinerU：下载结果…');
		const zipRes = await fetch(done.full_zip_url);
		if (!zipRes.ok) throw new Error('结果下载失败（HTTP ' + zipRes.status + '）');
		const zipBytes = new Uint8Array(await zipRes.arrayBuffer());
		const zipPath = PathUtils.join(PathUtils.tempDir, 'mdnotes-mineru-' + Date.now() + '.zip');
		await IOUtils.write(zipPath, zipBytes);
		try {
			setStatus(inst, 'MinerU：解压并写入笔记…');
			await extractZipEntries(zipPath, mdPath, imagesDir);
		}
		finally {
			await IOUtils.remove(zipPath).catch(() => { });
		}

		const att2 = await core()._attachNote(inst.item, mdPath);
		log('mineru attached ' + (att2 && att2.id));
		await inst.refresh();
		if (core()._openNote) await core()._openNote(inst, { path: mdPath });
		return mdPath;
	}

	/* ---------- full-text selection (chat / deep-read context) ---------- */

	/* derived files are never used as the full-text source */
	const DERIVED_MD = /\.(zh|bilingual)\.md$|\.精读\.md$|\.对话\.md$/i;

	/* Pick the full-text markdown of the item. By default a .mineru.md file
	 * wins (it is the canonical MinerU conversion), falling back to the
	 * largest other markdown (used by deep read). With { mineruOnly: true }
	 * the fallback is off — chat calls it this way so an item without a
	 * MinerU conversion gets a "convert first" hint instead of an arbitrary
	 * note silently used as the paper's full text.
	 * Returns { path, size, name } or null. */
	async function pickFullText(inst, opts) {
		const mineruOnly = !!(opts && opts.mineruOnly);
		let mineru = null;
		let best = null;
		let bestSize = -1;
		for (const n of (inst.notes || [])) {
			if (n.kind === 'zotero' || !n.path) continue;
			if (DERIVED_MD.test(n.path)) continue;
			let size = -1;
			try { size = (await IOUtils.stat(n.path)).size; }
			catch (e) { continue; }
			const cand = { path: n.path, size, name: n.name || PathUtils.filename(n.path) };
			if (/\.mineru\.md$/i.test(n.path)) {
				if (!mineru || size > mineru.size) mineru = cand;
			}
			else if (size > bestSize) {
				bestSize = size;
				best = cand;
			}
		}
		return mineru || (mineruOnly ? null : best);
	}

	/* ---------- LLM gateway (OpenAI-compatible chat completions) ---------- */

	/* Multi-turn chat call with optional SSE streaming.
	 * onDelta (when given) receives the FULL accumulated text after every
	 * chunk; pass `signal` (AbortController.signal) to allow cancellation.
	 * Non-streaming callers keep using llmChat(). */
	async function llmChatMessages({ system, messages, temperature = 0.2, onDelta, signal }) {
		const cfg = readConfig();
		requireLLM(cfg);
		const url = cfg.aiApiBase + '/chat/completions';
		const chatMessages = [];
		if (system) chatMessages.push({ role: 'system', content: system });
		for (const m of (messages || [])) chatMessages.push({ role: m.role, content: m.content });
		const wantStream = typeof onDelta === 'function';
		const body = {
			model: cfg.aiModel,
			messages: chatMessages,
			temperature,
			stream: wantStream
		};
		if (cfg.aiMaxOutputTokens > 0) body.max_tokens = cfg.aiMaxOutputTokens;
		const controller = signal ? null : new AbortController();
		const timer = controller ? setTimeout(() => controller.abort(), LLM_TIMEOUT_MS) : null;
		try {
			const res = await fetch(url, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: 'Bearer ' + cfg.aiApiKey
				},
				body: JSON.stringify(body),
				signal: signal || (controller && controller.signal)
			});
			if (!res.ok) {
				const text = await res.text().catch(() => '');
				throw new Error('LLM 请求失败（HTTP ' + res.status + '）' + (text ? ': ' + text.slice(0, 300) : ''));
			}
			const pickContent = (data) => {
				const content = data && data.choices && data.choices[0]
					&& data.choices[0].message && data.choices[0].message.content;
				if (!content) throw new Error('LLM 返回内容为空');
				return content;
			};
			if (!wantStream) {
				return pickContent(await res.json());
			}
			// streaming: SSE unless the server answered plain JSON anyway
			const ct = (res.headers.get('content-type') || '').toLowerCase();
			if (!res.body || ct.includes('application/json')) {
				const content = pickContent(await res.json());
				onDelta(content);
				return content;
			}
			const reader = res.body.getReader();
			const dec = new TextDecoder();
			let buf = '';
			let full = '';
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				buf += dec.decode(value, { stream: true });
				let nl;
				while ((nl = buf.indexOf('\n')) >= 0) {
					const line = buf.slice(0, nl).trim();
					buf = buf.slice(nl + 1);
					if (!line.startsWith('data:')) continue;
					const payload = line.slice(5).trim();
					if (!payload || payload === '[DONE]') continue;
					try {
						const j = JSON.parse(payload);
						const d = j.choices && j.choices[0] && (j.choices[0].delta || j.choices[0].message);
						if (d && d.content) {
							full += d.content;
							onDelta(full);
						}
					}
					catch (e) { /* keepalive / partial line — ignored */ }
				}
			}
			if (!full) throw new Error('LLM 流式返回为空');
			return full;
		}
		catch (e) {
			if (e && e.name === 'AbortError') {
				const err = new Error('LLM 请求已取消');
				err.aborted = true;
				throw err;
			}
			throw e;
		}
		finally {
			if (timer) clearTimeout(timer);
		}
	}

	async function llmChat({ system, user, temperature = 0.2, onProgress }) {
		return llmChatMessages({
			system,
			messages: [{ role: 'user', content: user }],
			temperature
		});
	}

	/* ---------- markdown block utilities ---------- */

	function splitBlocks(md) {
		const raw = String(md || '').split(/\n\n+/);
		const blocks = [];
		let buf = null;
		let fences = 0;
		for (const part of raw) {
			if (buf !== null) {
				buf.push(part);
				fences += (part.match(/^[ \t]*(```|~~~)/gm) || []).length;
				if (fences % 2 === 0) {
					blocks.push(buf.join('\n\n'));
					buf = null;
					fences = 0;
				}
				continue;
			}
			const opens = (part.match(/^[ \t]*(```|~~~)/gm) || []).length;
			if (opens % 2 === 1) {
				buf = [part];
				fences = opens;
				continue;
			}
			blocks.push(part);
		}
		if (buf !== null) blocks.push(buf.join('\n\n'));
		return blocks.filter((b) => b.trim().length);
	}

	function needsTranslation(block) {
		const t = block.trim();
		if (!t) return false;
		if (/^```/.test(t) && t.endsWith('```')) return false;          // fenced code
		if (/^~~~/.test(t) && t.endsWith('~~~')) return false;
		if (/^\$\$[\s\S]*\$\$$/.test(t)) return false;                  // display math
		if (/^!\[[^\]]*\]\([^)]*\)\s*$/.test(t)) return false;          // single image
		if (/^!\[\[[^\]]*\]\]\s*$/.test(t)) return false;               // obsidian embed
		if (/^(<image[^>]*>|<!--[\s\S]*-->)$/i.test(t)) return false;
		return true;
	}

	function chunkBlocks(blocks) {
		const chunks = [];
		let cur = [];
		let size = 0;
		for (let i = 0; i < blocks.length; i++) {
			if (!needsTranslation(blocks[i])) continue;
			cur.push(i);
			size += blocks[i].length;
			if (size >= CHUNK_CHARS) {
				chunks.push(cur);
				cur = [];
				size = 0;
			}
		}
		if (cur.length) chunks.push(cur);
		return chunks;
	}

	function quoteBlock(block) {
		return block.split('\n').map((l) => '> ' + l).join('\n');
	}

	/* ---------- translation ---------- */

	async function translateMarkdown(inst, content, mode) {
		const blocks = splitBlocks(content);
		const translated = blocks.slice();
		const chunks = chunkBlocks(blocks);
		log('translate: ' + blocks.length + ' blocks in ' + chunks.length + ' chunk(s), mode=' + mode);
		const zh = mode === 'bilingual'
			? '你是专业的学术翻译。将用户提供的每个 Markdown 片段翻译为简体中文，用于构造中英对照文档。要求：严格保留 Markdown 的结构与层级（标题、列表、表格）；行内公式、块级公式、代码、引用标记（如 [@key]、(Smith 2020)）、图片与链接的路径和 URL 一律原样保留，不作翻译；专有名词首次出现时可保留英文原文。将每个输入片段的译文按原顺序输出，片段之间且仅在片段之间插入单独一行 ' + BLOCK_SEP + ' 作为分隔；译文的片段数量必须与输入一致。重要：你的输出会被程序原样拼接成文档，因此第一个字符必须就是第一段输入的译文——禁止任何前言、问候、解释、确认语或对输入的评论（例如不要评论模板、格式或任务本身）。'
			: '你是专业的学术翻译。将用户提供的 Markdown 内容完整翻译为简体中文。严格保留 Markdown 的结构与层级（标题、列表、表格）；行内公式、块级公式、代码、引用标记、图片与链接的路径和 URL 一律原样保留，不作翻译。将每个输入片段的译文按原顺序输出，片段之间且仅在片段之间插入单独一行 ' + BLOCK_SEP + ' 作为分隔。重要：你的输出会被程序原样拼接成文档，因此第一个字符必须就是第一段输入的译文——禁止任何前言、问候、解释、确认语或对输入的评论（例如不要评论模板、格式或任务本身）。';
		for (let c = 0; c < chunks.length; c++) {
			const idxs = chunks[c];
			setStatus(inst, '翻译中：第 ' + (c + 1) + '/' + chunks.length + ' 段…');
			const payload = idxs.map((i) => blocks[i]).join('\n\n' + BLOCK_SEP + '\n\n');
			const out = (await llmChat({ system: zh, user: payload })).trim();
			let pieces = out.split(BLOCK_SEP).map((s) => s.trim());
			if (pieces.length !== idxs.length) {
				// tolerate separators glued into lines
				pieces = out.split(/^[ \t]*<<<MDN>>>[ \t]*$/gm).map((s) => s.trim());
			}
			if (pieces.length === idxs.length) {
				idxs.forEach((bi, k) => {
					translated[bi] = mode === 'bilingual'
						? pieces[k] + '\n\n' + quoteBlock(blocks[bi])
						: pieces[k];
				});
			}
			else {
				// model broke the protocol: fall back without block alignment
				log('chunk ' + c + ': separator count mismatch (' + pieces.length + ' vs ' + idxs.length + '), falling back');
				if (mode === 'bilingual') {
					idxs.forEach((bi) => {
						translated[bi] = out + '\n\n' + quoteBlock(blocks[bi]);
					});
				}
				else {
					idxs.forEach((bi, k) => {
						translated[bi] = k === 0 ? out : '';
					});
				}
			}
		}
		return translated.filter((b) => b !== '').join('\n\n');
	}

	async function translateCurrent(inst, mode) {
		if (!inst.current || !inst.content) throw new Error('请先打开一篇要翻译的笔记');
		const suffix = mode === 'bilingual' ? '.bilingual.md' : '.zh.md';
		const target = inst.current.replace(/\.md$/i, '') + suffix;
		setStatus(inst, '翻译：准备中…');
		const result = await translateMarkdown(inst, inst.content, mode);
		await IOUtils.writeUTF8(target, result);
		const att2 = await core()._attachNote(inst.item, target);
		log('translation attached ' + (att2 && att2.id));
		await inst.refresh();
		if (core()._openNote) await core()._openNote(inst, { path: target });
		return target;
	}

	/* ---------- deep-read report ---------- */

	const DEEPREAD_SYSTEM = '你是具有顶刊发表背景的资深研究员，擅长撰写深入、批判、可操作的中文文献精读报告。要求：严格忠于原文，不编造数据与结论；关键结果要引用论文中的具体数字；「局限与质疑」部分要有独立判断而非泛泛而谈；输出为规范 Markdown，公式使用 $...$ / $$...$$。';

	function deepReadUserPrompt(title, md) {
		return [
			'请基于下面的论文全文，用中文撰写一份文献精读报告，严格按以下结构输出：',
			'',
			'---',
			'title: "精读报告：' + title + '"',
			'tags: [精读报告]',
			'---',
			'',
			'# 精读报告：' + title,
			'',
			'## 0. 论文速览',
			'（表格：题目/期刊与年份 | DOI | 一句话定位 | 证据等级 | 主要产物）',
			'',
			'## 1. 核心问题与动机',
			'## 2. 方法框架',
			'（如涉及流水线/多阶段方法，用表格或分步说明；保留关键术语的英文）',
			'## 3. 关键结果',
			'（必须引用论文中的具体数字；适合用表格时用表格）',
			'## 4. 创新点',
			'## 5. 局限与质疑',
			'（独立判断，指出论文自己未承认的弱点）',
			'## 6. 可迁移点',
			'（对后续研究或工程实践的借鉴，要具体）',
			'## 7. 全文思维图',
			'（一个 ```mermaid mindmap 代码块，概括全文结构）',
			'## 8. 相关文献',
			'（从参考文献中挑出与主题最相关的条目，注明在文中哪部分被引用）',
			'',
			'论文标题：' + title,
			'',
			'论文全文：',
			'',
			md
		].join('\n');
	}

	async function deepReadCurrent(inst) {
		if (!inst.item) throw new Error('请先选中一个文献条目');
		// pick the best available full text (prefers .mineru.md), ignoring
		// derived files like translations / previous reports / transcripts
		const full = await pickFullText(inst);
		if (!full) throw new Error('该条目下没有可用的 Markdown 全文（请先运行 MinerU 转换或关联一篇笔记）');
		let md = await IOUtils.readUTF8(full.path);
		const srcName = full.name;
		const bestSize = full.size;
		if (md.length > MAX_DEEPREAD_CHARS) {
			md = md.slice(0, MAX_DEEPREAD_CHARS) + '\n\n> [MD Notes] 内容过长，超出部分已被截断。';
			log('deepread: input truncated to ' + MAX_DEEPREAD_CHARS + ' chars');
		}
		let title = '';
		try {
			let tItem = inst.item;
			if (tItem.isAttachment && tItem.isAttachment() && tItem.parentItemID) {
				const parent = Zotero.Items.get(tItem.parentItemID);
				if (parent) tItem = parent;
			}
			title = tItem.getField('title') || '';
		}
		catch (e) { /* ignore */ }
		if (!title) title = inst.els && inst.els.title ? inst.els.title.textContent : '论文';
		const base = await itemBaseName(inst.item);
		const dir = PathUtils.parent(full.path);
		const target = PathUtils.join(dir, base + '.精读.md');
		setStatus(inst, '精读：输入 ' + srcName + '（' + Math.round(bestSize / 1024) + ' KB），生成中…');
		const result = (await llmChat({
			system: DEEPREAD_SYSTEM,
			user: deepReadUserPrompt(title.trim(), md),
			temperature: 0.4
		})).trim();
		await IOUtils.writeUTF8(target, result);
		const att2 = await core()._attachNote(inst.item, target);
		log('deepread attached ' + (att2 && att2.id));
		await inst.refresh();
		if (core()._openNote) await core()._openNote(inst, { path: target });
		return target;
	}

	/* ---------- entry points ---------- */

	async function run(inst, kind) {
		if (!inst) return;
		if (inst.aiBusy) {
			setStatus(inst, '[AI] 已有 AI 任务在运行，请等待完成');
			return;
		}
		inst.aiBusy = true;
		const label = { mineru: 'MinerU 转换', translateZh: '翻译（中文）', translateBi: '翻译（中英对照）', deepread: '精读报告' }[kind] || kind;
		try {
			setStatus(inst, label + '：开始…');
			if (kind === 'mineru') await mineruConvert(inst);
			else if (kind === 'translateZh') await translateCurrent(inst, 'zh');
			else if (kind === 'translateBi') await translateCurrent(inst, 'bilingual');
			else if (kind === 'deepread') await deepReadCurrent(inst);
			else throw new Error('未知的 AI 操作: ' + kind);
			setStatus(inst, label + '：完成');
			log(kind + ' done');
		}
		catch (e) {
			log(kind + ' failed', e);
			setStatus(inst, '[AI] ' + label + '失败：' + (e && e.message ? e.message : e));
		}
		finally {
			inst.aiBusy = false;
		}
	}

	function toggleMenu(inst, anchor) {
		const doc = anchor.ownerDocument;
		const old = doc.getElementById('mdn-ai-popup');
		if (old) old.remove();
		const popup = doc.createElementNS(XUL_NS, 'menupopup');
		popup.id = 'mdn-ai-popup';
		const addItem = (label, kind, disabled) => {
			const mi = doc.createElementNS(XUL_NS, 'menuitem');
			mi.setAttribute('label', label);
			if (disabled) mi.setAttribute('disabled', 'true');
			mi.addEventListener('command', () => {
				popup.hidePopup();
				run(inst, kind);
			});
			popup.appendChild(mi);
			return mi;
		};
		const hasNote = !!(inst.current && inst.content);
		addItem('MinerU：将本文 PDF 转为 MD 笔记', 'mineru', !inst.item);
		popup.appendChild(doc.createElementNS(XUL_NS, 'menuseparator'));
		addItem('翻译当前笔记为中文', 'translateZh', !hasNote);
		addItem('翻译当前笔记为中英对照', 'translateBi', !hasNote);
		popup.appendChild(doc.createElementNS(XUL_NS, 'menuseparator'));
		addItem('AI 精读：生成本笔记的精读报告', 'deepread', !hasNote);
		doc.documentElement.appendChild(popup);
		popup.openPopup(anchor, 'after_end', 0, 0, false, false);
	}

window.MDNotesAI = {
	run,
	toggleMenu,
	mineruConvert,
	translateCurrent,
	deepReadCurrent,
	// shared helpers for chat.js
	readConfig,
	requireLLM,
	pickFullText,
	itemBaseName,
	llmChatMessages
};
})();
