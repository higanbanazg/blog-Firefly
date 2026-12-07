// 本地内容后台的前端逻辑。
//
// 这里刻意不做任何构建：一个原生 JS 文件，浏览器直接跑。后台只在本机
// 127.0.0.1 上活着，没有打包、没有依赖、没有框架，坏了也就是刷新一下。
//
// 正文一律走 <textarea> 原样收发。本站有 15 个自定义 remark/rehype 插件
// （Mermaid、PlantUML、KaTeX、wiki 链接、admonition、图片网格……），
// 任何「富文本编辑器」都会在解析-再序列化的过程中把这些语法改坏，
// 所以这里根本不解析 Markdown，只当纯文本搬运。

const TOKEN = window.ADMIN_TOKEN;
const $ = (id) => document.getElementById(id);

let state = {
	posts: [],
	dynamics: [],
	friends: [],
	ads: [],
	gallery: [],
	git: null,
	site: "",
	today: "",
};
let curPost = null; // 当前编辑的文章，null = 未选择
let curDyn = null;
let curAlbum = null;
// 广告位「上次保存」的快照，reload() 从服务端数据拍下，预览按钮靠它判断有没有
// 没保存的改动。不能拿 state.ads 比：增删、排序、上传图片都会把页面上的编辑
// （包括还没保存的）写回 state.ads，它只是重新渲染用的工作副本。
let savedAdsKey = "[]";

/* ------------------------------ 基础工具 ------------------------------ */

function toast(msg, kind) {
	const el = document.createElement("div");
	el.className = `toast ${kind || ""}`;
	el.textContent = msg;
	document.body.appendChild(el);
	setTimeout(() => el.remove(), kind === "err" ? 7000 : 3000);
}

function esc(s) {
	const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
	return String(s ?? "").replace(/[&<>"]/g, (c) => map[c]);
}

async function api(path, opts) {
	const res = await fetch(path, {
		headers: { "X-Admin-Token": TOKEN, "Content-Type": "application/json" },
		...opts,
	});
	const json = await res
		.json()
		.catch(() => ({ ok: false, error: "响应不是合法 JSON" }));
	if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
	return json.data;
}

const post = (path, body) =>
	api(path, { method: "POST", body: JSON.stringify(body || {}) });

/* -------------------------------- 加载 -------------------------------- */

async function reload() {
	state = await api("/api/state");
	savedAdsKey = normAds(state.ads);
	renderGit();
	renderPostList();
	renderDynList();
	renderAlbumList();
	renderFriends();
	renderAds();
	const cats = [...new Set(state.posts.map((p) => p.category).filter(Boolean))];
	$("categories").innerHTML = cats
		.map((c) => `<option value="${esc(c)}">`)
		.join("");
}

function renderGit() {
	const n = state.git.content.length;
	// || []：ui.js 每次刷新页面都从磁盘现读，server.ts 却要重启 pnpm admin 才
	// 生效，两边可能一新一旧，旧服务端没有 unpushed 字段。
	const k = (state.git.unpushed || []).length;
	const chip = $("gitChip");
	const parts = [state.git.branch, n === 0 ? "无改动" : `${n} 处未发布改动`];
	if (k > 0) parts.push(`${k} 个提交未推送`);
	chip.textContent = parts.join(" · ");
	chip.classList.toggle("dirty", n > 0 || k > 0);
}

/* -------------------------------- 文章 -------------------------------- */

function renderPostList() {
	const rows = state.posts.map((p) => {
		const on = curPost && curPost.originalSlug === p.slug ? " on" : "";
		return `<button type="button" class="item${on}" data-slug="${esc(p.slug)}">
			<div class="item-title">${esc(p.title || p.slug)}</div>
			<div class="item-meta">
				<span>${esc(p.published)}</span>
				${p.draft ? '<span class="badge draft">草稿</span>' : ""}
				${p.pinned ? '<span class="badge pin">置顶</span>' : ""}
				${p.category ? `<span>${esc(p.category)}</span>` : ""}
				<span>${p.words} 字</span>
			</div>
		</button>`;
	});
	$("postList").innerHTML =
		rows.join("") || '<div class="panel-body hint">还没有文章</div>';
}

function blankPost() {
	return {
		slug: "",
		originalSlug: "",
		title: "",
		published: state.today,
		updated: "",
		description: "",
		image: "",
		tags: [],
		category: "",
		draft: true,
		lang: "",
		pinned: false,
		author: "",
		sourceLink: "",
		licenseName: "",
		licenseUrl: "",
		comment: true,
		password: "",
		passwordHint: "",
		body: "",
	};
}

// 老文章的图片目录和 slug 常常对不上：3x-ui-vless-reality 那篇，图一直放在
// images/3x-ui/ 下。所以打开文章时先从正文里认出它已经在用的目录，认不出来
// 才退回 slug——否则粘一张图就会凭空多出个新文件夹。
function detectImgDir(body, slug) {
	const hits = [...body.matchAll(/\.\/images\/([^/)\]\s]+)\//g)].map(
		(m) => m[1],
	);
	if (hits.length === 0) return slug;
	// 一篇文章理论上只用一个目录，真混用了就取出现次数最多的那个
	const tally = new Map();
	for (const h of hits) tally.set(h, (tally.get(h) || 0) + 1);
	return [...tally].sort((a, b) => b[1] - a[1])[0][0];
}

// 图片目录默认跟着 slug 走，但用户手动改过就不再自动跟
function syncImgDir() {
	if ($("p-imgdir").dataset.touched) return;
	$("p-imgdir").value = $("p-slug").value.trim();
}

function fillPost(p) {
	curPost = p;
	$("postHead").textContent = p.originalSlug
		? `编辑：${p.originalSlug}`
		: "新建文章";
	$("p-title").value = p.title;
	$("p-slug").value = p.slug;
	$("p-published").value = p.published;
	$("p-updated").value = p.updated;
	$("p-category").value = p.category;
	$("p-tags").value = p.tags.join(", ");
	$("p-image").value = p.image;
	$("p-description").value = p.description;
	$("p-author").value = p.author;
	$("p-sourceLink").value = p.sourceLink;
	$("p-licenseName").value = p.licenseName;
	$("p-licenseUrl").value = p.licenseUrl;
	$("p-password").value = p.password;
	$("p-passwordHint").value = p.passwordHint;
	$("p-lang").value = p.lang;
	$("p-draft").checked = p.draft;
	$("p-pinned").checked = p.pinned;
	$("p-comment").checked = p.comment;
	$("body").value = p.body;
	const imgDir = detectImgDir(p.body, p.slug);
	$("p-imgdir").value = imgDir;
	if (imgDir && imgDir !== p.slug) {
		// 正文里认出来的目录和 slug 不一致，说明这篇文章有自己的约定，
		// 之后改 slug 也不该把它冲掉
		$("p-imgdir").dataset.touched = "1";
	} else {
		delete $("p-imgdir").dataset.touched;
	}
	$("btnPreviewPost").href = `http://localhost:4321/posts/${p.slug || ""}/`;
	renderPostList();
}

function collectPost() {
	return {
		slug: $("p-slug").value.trim(),
		originalSlug: curPost ? curPost.originalSlug : "",
		title: $("p-title").value.trim(),
		published: $("p-published").value,
		updated: $("p-updated").value,
		description: $("p-description").value.trim(),
		image: $("p-image").value.trim(),
		tags: $("p-tags")
			.value.split(",")
			.map((t) => t.trim())
			.filter(Boolean),
		category: $("p-category").value.trim(),
		draft: $("p-draft").checked,
		lang: $("p-lang").value.trim(),
		pinned: $("p-pinned").checked,
		author: $("p-author").value.trim(),
		sourceLink: $("p-sourceLink").value.trim(),
		licenseName: $("p-licenseName").value.trim(),
		licenseUrl: $("p-licenseUrl").value.trim(),
		comment: $("p-comment").checked,
		password: $("p-password").value,
		passwordHint: $("p-passwordHint").value.trim(),
		body: $("body").value,
	};
}

async function openPost(slug) {
	try {
		fillPost(await api(`/api/post?slug=${encodeURIComponent(slug)}`));
	} catch (err) {
		toast(err.message, "err");
	}
}

$("postList").addEventListener("click", (e) => {
	const btn = e.target.closest(".item");
	if (btn) openPost(btn.dataset.slug);
});

$("btnNewPost").onclick = () => fillPost(blankPost());

// 标题转 slug 要走服务端：拼音转换用的是 pinyin-pro，和 new-post.js 同一套
// 算法，前端没有这个库。只在「新建且用户没手动改过 slug」时自动带出，
// 已发布的文章不动 slug，避免手滑把线上网址改掉。
let slugTimer = null;
$("p-title").addEventListener("input", () => {
	if (!curPost || curPost.originalSlug || $("p-slug").dataset.touched) return;
	clearTimeout(slugTimer);
	slugTimer = setTimeout(async () => {
		const title = $("p-title").value.trim();
		if (!title) return;
		try {
			const r = await api(`/api/slug?title=${encodeURIComponent(title)}`);
			if (!$("p-slug").dataset.touched) $("p-slug").value = r.slug;
		} catch {
			/* slug 只是便利功能，失败就让用户自己填 */
		}
	}, 300);
});

$("p-slug").addEventListener("input", () => {
	$("p-slug").dataset.touched = "1";
	syncImgDir();
});

$("p-imgdir").addEventListener("input", () => {
	$("p-imgdir").dataset.touched = "1";
});

$("btnSavePost").onclick = async () => {
	if (!curPost) {
		toast("先选一篇文章或点新建", "err");
		return;
	}
	try {
		const r = await post("/api/post/save", collectPost());
		delete $("p-slug").dataset.touched;
		await reload();
		await openPost(r.slug);
		toast(`已保存 ${r.file}`, "ok");
	} catch (err) {
		toast(err.message, "err");
	}
};

$("btnDelPost").onclick = async () => {
	if (!curPost?.originalSlug) {
		toast("这篇还没保存过", "err");
		return;
	}
	if (!confirm(`确定删除文章 ${curPost.originalSlug} ？图片目录不会被删。`)) {
		return;
	}
	try {
		await post("/api/post/delete", { slug: curPost.originalSlug });
		curPost = null;
		$("postHead").textContent = "未选择";
		await reload();
		toast("已删除", "ok");
	} catch (err) {
		toast(err.message, "err");
	}
};

/* -------------------------------- 动态 -------------------------------- */

function renderDynList() {
	const rows = state.dynamics.map((d) => {
		const on = curDyn && curDyn.file === d.file ? " on" : "";
		return `<button type="button" class="item${on}" data-file="${esc(d.file)}">
			<div class="item-title">${esc(d.excerpt || "(空)")}</div>
			<div class="item-meta">
				<span class="mono">${esc(d.file.replace(/\.md$/, ""))}</span>
				${d.pinned ? '<span class="badge pin">置顶</span>' : ""}
				${d.location ? `<span>${esc(d.location)}</span>` : ""}
			</div>
		</button>`;
	});
	$("dynList").innerHTML =
		rows.join("") || '<div class="panel-body hint">还没有动态</div>';
}

function fillDyn(d) {
	curDyn = d;
	$("dynHead").textContent = d.file ? `编辑：${d.file}` : "新建动态";
	$("d-published").value = d.published;
	$("d-location").value = d.location;
	$("d-pinned").checked = d.pinned;
	$("d-body").value = d.body;
	renderDynList();
}

async function openDyn(file) {
	try {
		fillDyn(await api(`/api/dynamic?file=${encodeURIComponent(file)}`));
	} catch (err) {
		toast(err.message, "err");
	}
}

$("dynList").addEventListener("click", (e) => {
	const btn = e.target.closest(".item");
	if (btn) openDyn(btn.dataset.file);
});

$("btnNewDyn").onclick = () =>
	fillDyn({ file: "", published: "", pinned: false, location: "", body: "" });

$("btnSaveDyn").onclick = async () => {
	if (!curDyn) {
		toast("先选一条动态或点新建", "err");
		return;
	}
	try {
		const r = await post("/api/dynamic/save", {
			file: curDyn.file,
			published: $("d-published").value.trim(),
			pinned: $("d-pinned").checked,
			location: $("d-location").value.trim(),
			body: $("d-body").value,
		});
		await reload();
		await openDyn(r.file);
		toast(`已保存 ${r.file}`, "ok");
	} catch (err) {
		toast(err.message, "err");
	}
};

$("btnDelDyn").onclick = async () => {
	if (!curDyn?.file) {
		toast("这条还没保存过", "err");
		return;
	}
	if (!confirm(`确定删除动态 ${curDyn.file} ？`)) return;
	try {
		await post("/api/dynamic/delete", { file: curDyn.file });
		curDyn = null;
		$("dynHead").textContent = "未选择";
		await reload();
		toast("已删除", "ok");
	} catch (err) {
		toast(err.message, "err");
	}
};

/* ------------------------------ 图片上传 ------------------------------ */

function insertAtCursor(area, text) {
	const s = area.selectionStart;
	const e = area.selectionEnd;
	area.value = area.value.slice(0, s) + text + area.value.slice(e);
	area.selectionStart = s + text.length;
	area.selectionEnd = s + text.length;
	area.focus();
}

// 上传后在提示里报一下体积变化，好知道这道转码到底省了多少
function sizeNote(r) {
	const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
	if (!r.converted) return `（${kb(r.outBytes)}，未转码）`;
	const cut = Math.round((1 - r.outBytes / r.rawBytes) * 100);
	return `（${kb(r.rawBytes)} → ${kb(r.outBytes)}，省 ${cut}%）`;
}

function readDataUrl(file) {
	return new Promise((ok, no) => {
		const r = new FileReader();
		r.onload = () => ok(r.result);
		r.onerror = () => no(new Error(`读取 ${file.name} 失败`));
		r.readAsDataURL(file);
	});
}

// kind 决定图片落到哪：
//   post    -> src/content/posts/images/<目录>/，返回 ./images/<目录>/x.avif
//              相对路径，Astro 会接手做优化。目录取「图片目录」输入框，默认
//              是 slug，老文章则是从正文里认出来的那个
//   dynamic -> public/dynamic-images/，返回 /dynamic-images/x.avif 站内绝对
//              路径。动态的图片是被 dynamic-data.ts 抽出来原样塞进 <img src>，
//              不走 Astro 优化，所以必须放在 public 下
//   ad      -> public/slot-images/，返回 /slot-images/x.avif。同样不走
//              Astro 优化；目录名避开 ads/banner/promo 这些词，否则会被
//              广告拦截器按路径命中，读者那边图直接不显示
async function uploadFiles(files, kind, area) {
	for (const file of files) {
		if (!file.type.startsWith("image/")) continue;
		try {
			const data = await readDataUrl(file);
			const slug = kind === "post" ? $("p-slug").value.trim() || "misc" : "";
			const dir = kind === "post" ? $("p-imgdir").value.trim() : "";
			const r = await post("/api/upload", {
				kind,
				slug,
				dir,
				filename: file.name,
				data,
			});
			insertAtCursor(area, `![](${r.markdown})\n`);
			toast(`已上传 ${r.markdown} ${sizeNote(r)}`, "ok");
		} catch (err) {
			toast(err.message, "err");
		}
	}
}

function wireEditor(dropId, areaId, kind, inputId, btnId) {
	const drop = $(dropId);
	const area = $(areaId);

	drop.addEventListener("dragover", (e) => {
		e.preventDefault();
		drop.classList.add("over");
	});
	drop.addEventListener("dragleave", () => drop.classList.remove("over"));
	drop.addEventListener("drop", (e) => {
		e.preventDefault();
		drop.classList.remove("over");
		uploadFiles(e.dataTransfer.files, kind, area);
	});

	area.addEventListener("paste", (e) => {
		const files = [...(e.clipboardData?.files || [])];
		if (files.length) {
			e.preventDefault();
			uploadFiles(files, kind, area);
		}
	});

	// 正文里 Tab 应该插入制表符，而不是把焦点跳走。
	area.addEventListener("keydown", (e) => {
		if (e.key === "Tab") {
			e.preventDefault();
			insertAtCursor(area, "\t");
		}
	});

	$(btnId).onclick = () => $(inputId).click();
	$(inputId).onchange = (e) => {
		uploadFiles(e.target.files, kind, area);
		e.target.value = "";
	};
}

wireEditor("postDrop", "body", "post", "postImgInput", "btnPickPostImg");
wireEditor("dynDrop", "d-body", "dynamic", "dynImgInput", "btnPickDynImg");

/* -------------------------------- 相册 -------------------------------- */

function formatBytes(n) {
	if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
	return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function renderAlbumList() {
	const albums = state.gallery || [];
	$("albumCount").textContent = albums.length ? `${albums.length} 个` : "";
	const rows = albums.map((a) => {
		const on = curAlbum && curAlbum.originalId === a.id ? " on" : "";
		const thumb = a.effectiveCover
			? `<img class="album-thumb" src="${esc(a.effectiveCover)}" alt="" />`
			: '<div class="album-thumb empty">🖼</div>';
		return `<button type="button" class="item${on}" data-id="${esc(a.id)}">
			<div class="album-item">
				${thumb}
				<div class="album-info">
					<div class="item-title">${esc(a.name || a.id)}</div>
					<div class="item-meta">
						<span class="mono">${esc(a.id)}</span>
						<span>${a.photoCount} 张</span>
						${a.date ? `<span>${esc(a.date)}</span>` : ""}
						${a.encrypted ? '<span class="badge draft">加密</span>' : ""}
					</div>
				</div>
			</div>
		</button>`;
	});
	$("albumList").innerHTML =
		rows.join("") ||
		'<div class="panel-body hint">还没有相册，点右上角「新建」</div>';
	for (const img of $("albumList").querySelectorAll(".album-thumb")) {
		if (img.tagName === "IMG") {
			img.addEventListener("error", () => {
				img.style.visibility = "hidden";
			});
		}
	}
}

function blankAlbum() {
	return {
		id: "",
		originalId: "",
		name: "",
		description: "",
		date: state.today,
		location: "",
		tags: [],
		cover: "",
		password: "",
		passwordHint: "",
		remoteUrls: "",
		photos: [],
		effectiveCover: "",
	};
}

function renderGalleryPhotos() {
	const box = $("galleryPhotos");
	if (!curAlbum?.originalId) {
		$("photoCount").textContent = "";
		box.innerHTML =
			'<p class="hint">新建相册填写名称后，点「保存相册」（或直接拖入照片自动创建）即可管理照片。</p>';
		return;
	}
	const photos = curAlbum.photos || [];
	const manualCover = $("g-cover").value.trim();
	const effectiveCover = manualCover || curAlbum.effectiveCover || "";
	$("photoCount").textContent = `${photos.length} 张本地照片`;
	if (!photos.length) {
		box.innerHTML =
			'<p class="hint">这个相册还没有本地照片，拖入或点「批量上传照片」添加。</p>';
		return;
	}
	box.innerHTML = `<div class="photo-grid">${photos
		.map((p) => {
			const isManual = manualCover !== "" && manualCover === p.url;
			const isAuto = !manualCover && effectiveCover === p.url;
			const isCover = isManual || isAuto;
			const badge = isManual
				? '<span class="photo-badge">当前封面</span>'
				: isAuto
					? '<span class="photo-badge auto">默认封面</span>'
					: "";
			return `<div class="photo-card${isCover ? " is-cover" : ""}" data-file="${esc(p.name)}" data-url="${esc(p.url)}">
				<a class="photo-wrap" href="${esc(p.url)}" target="_blank" rel="noopener" title="点击查看原图">
					<img src="${esc(p.url)}" alt="${esc(p.name)}" loading="lazy" />
					${badge}
				</a>
				<div class="photo-meta">
					<div class="photo-name mono" title="${esc(p.name)}">${esc(p.name)}</div>
					<div class="photo-foot">
						<span class="hint">${formatBytes(p.bytes)}</span>
					</div>
				</div>
				<div class="photo-actions">
					<button type="button" class="btn" data-act="cover"${isManual ? " disabled" : ""}>${isManual ? "已设封面" : "设为封面"}</button>
					<button type="button" class="btn danger" data-act="del">删除</button>
				</div>
			</div>`;
		})
		.join("")}</div>`;
}

function fillAlbum(a) {
	curAlbum = a;
	$("albumHead").textContent = a.originalId ? `编辑：${a.name}` : "新建相册";
	$("g-name").value = a.name;
	$("g-id").value = a.id;
	$("g-date").value = a.date;
	$("g-location").value = a.location;
	$("g-tags").value = (a.tags || []).join(", ");
	$("g-description").value = a.description;
	$("g-cover").value = a.cover;
	$("g-password").value = a.password;
	$("g-passwordHint").value = a.passwordHint;
	$("g-remoteUrls").value = a.remoteUrls || "";
	delete $("g-id").dataset.touched;
	$("btnPreviewAlbum").href = a.id
		? `http://localhost:4321/gallery/${a.id}/`
		: "http://localhost:4321/gallery/";
	renderAlbumList();
	renderGalleryPhotos();
}

function collectAlbum() {
	return {
		id: $("g-id").value.trim(),
		originalId: curAlbum ? curAlbum.originalId : "",
		name: $("g-name").value.trim(),
		date: $("g-date").value,
		location: $("g-location").value.trim(),
		tags: $("g-tags")
			.value.split(",")
			.map((t) => t.trim())
			.filter(Boolean),
		description: $("g-description").value.trim(),
		cover: $("g-cover").value.trim(),
		password: $("g-password").value,
		passwordHint: $("g-passwordHint").value.trim(),
		remoteUrls: $("g-remoteUrls").value,
	};
}

async function openAlbum(id) {
	try {
		fillAlbum(await api(`/api/gallery?id=${encodeURIComponent(id)}`));
	} catch (err) {
		toast(err.message, "err");
	}
}

async function saveCurrentAlbum(okMsg) {
	if (!curAlbum) {
		toast("先选一个相册或点新建", "err");
		return null;
	}
	const r = await post("/api/gallery/save", collectAlbum());
	delete $("g-id").dataset.touched;
	await reload();
	await openAlbum(r.id);
	toast(okMsg || `已保存相册 ${r.id}（${r.photoCount} 张照片）`, "ok");
	return r;
}

$("albumList").addEventListener("click", (e) => {
	const btn = e.target.closest(".item");
	if (btn) openAlbum(btn.dataset.id);
});

$("btnNewAlbum").onclick = () => {
	fillAlbum(blankAlbum());
	$("g-name").focus();
};

let albumSlugTimer = null;
$("g-name").addEventListener("input", () => {
	if (!curAlbum || curAlbum.originalId || $("g-id").dataset.touched) return;
	clearTimeout(albumSlugTimer);
	albumSlugTimer = setTimeout(async () => {
		const name = $("g-name").value.trim();
		if (!name) return;
		try {
			const r = await api(`/api/slug?title=${encodeURIComponent(name)}`);
			if (!$("g-id").dataset.touched) $("g-id").value = r.slug;
		} catch {
			/* 自动生成 ID 失败就让用户自己填 */
		}
	}, 300);
});

$("g-id").addEventListener("input", () => {
	$("g-id").dataset.touched = "1";
});

$("g-cover").addEventListener("input", () => {
	if (curAlbum?.originalId) renderGalleryPhotos();
});

$("btnSaveAlbum").onclick = async () => {
	try {
		await saveCurrentAlbum();
	} catch (err) {
		toast(err.message, "err");
	}
};

async function moveAlbum(delta) {
	if (!curAlbum?.originalId) {
		toast("先选一个已保存的相册", "err");
		return;
	}
	const ids = (state.gallery || []).map((a) => a.id);
	const i = ids.indexOf(curAlbum.originalId);
	const j = i + delta;
	if (i < 0 || j < 0 || j >= ids.length) return;
	[ids[i], ids[j]] = [ids[j], ids[i]];
	try {
		await post("/api/gallery/reorder", { ids });
		await reload();
		toast("已调整相册顺序", "ok");
	} catch (err) {
		toast(err.message, "err");
	}
}

$("btnAlbumUp").onclick = () => moveAlbum(-1);
$("btnAlbumDown").onclick = () => moveAlbum(1);

$("btnDelAlbum").onclick = async () => {
	if (!curAlbum?.originalId) {
		toast("这个相册还没保存过", "err");
		return;
	}
	if (
		!confirm(
			`确定删除相册「${curAlbum.name || curAlbum.originalId}」？\n图片目录 public/gallery/${curAlbum.originalId}/ 不会被删除。`,
		)
	) {
		return;
	}
	try {
		await post("/api/gallery/delete", { id: curAlbum.originalId });
		curAlbum = null;
		$("albumHead").textContent = "未选择";
		$("g-name").value = "";
		$("g-id").value = "";
		$("g-date").value = "";
		$("g-location").value = "";
		$("g-tags").value = "";
		$("g-description").value = "";
		$("g-cover").value = "";
		$("g-password").value = "";
		$("g-passwordHint").value = "";
		$("g-remoteUrls").value = "";
		$("btnPreviewAlbum").href = "http://localhost:4321/gallery/";
		await reload();
		renderGalleryPhotos();
		toast("已删除相册配置", "ok");
	} catch (err) {
		toast(err.message, "err");
	}
};

let galleryUploading = false;

async function uploadGalleryFiles(fileList) {
	if (galleryUploading) {
		toast("当前正在上传中，请稍候", "err");
		return;
	}
	const files = [...fileList].filter(
		(f) =>
			f.type.startsWith("image/") ||
			/\.(jpe?g|png|webp|avif|gif)$/i.test(f.name),
	);
	if (!files.length) {
		toast("没有可上传的图片文件", "err");
		return;
	}
	if (!curAlbum) {
		toast("请先在左侧选一个相册，或点「新建」创建相册", "err");
		return;
	}
	// 新建尚未保存的相册：如果已经填了名称就顺手先创建，省一步点击
	if (!curAlbum.originalId) {
		if (!$("g-name").value.trim()) {
			toast("请先填写相册名称并保存，再上传照片", "err");
			$("g-name").focus();
			return;
		}
		try {
			await saveCurrentAlbum("已创建相册，开始上传照片");
		} catch (err) {
			toast(err.message, "err");
			return;
		}
	} else if ($("g-id").value.trim() !== curAlbum.originalId) {
		toast("相册 ID 有未保存的修改，请先点「保存相册」再上传照片", "err");
		return;
	}

	const albumId = curAlbum.originalId;
	const statusEl = $("galleryUploadStatus");
	galleryUploading = true;
	$("btnPickGalleryImg").disabled = true;
	statusEl.classList.remove("hidden");

	let okCount = 0;
	let totalRaw = 0;
	let totalOut = 0;
	const errors = [];

	try {
		for (let i = 0; i < files.length; i++) {
			const file = files[i];
			statusEl.textContent = `正在上传 ${i + 1} / ${files.length}：${file.name}…`;
			try {
				const data = await readDataUrl(file);
				const r = await post("/api/upload", {
					kind: "gallery",
					slug: "",
					album: albumId,
					filename: file.name,
					data,
				});
				okCount += 1;
				totalRaw += r.rawBytes;
				totalOut += r.outBytes;
			} catch (err) {
				errors.push(`${file.name}：${err.message}`);
			}
		}

		// 只刷新照片列表与侧边状态，不覆盖表单里还没保存的文字编辑
		const [freshState, freshAlbum] = await Promise.all([
			api("/api/state"),
			api(`/api/gallery?id=${encodeURIComponent(albumId)}`),
		]);
		state = freshState;
		savedAdsKey = normAds(state.ads);
		curAlbum.photos = freshAlbum.photos;
		curAlbum.effectiveCover = freshAlbum.effectiveCover;
		renderGit();
		renderAlbumList();
		renderGalleryPhotos();

		if (okCount > 0) {
			const cut =
				totalRaw > 0 ? Math.round((1 - totalOut / totalRaw) * 100) : 0;
			const note =
				cut > 0
					? `（${formatBytes(totalRaw)} → ${formatBytes(totalOut)}，省 ${cut}%）`
					: `（${formatBytes(totalOut)}）`;
			toast(`已上传 ${okCount} 张照片 ${note}`, "ok");
		}
		if (errors.length > 0) {
			toast(`以下 ${errors.length} 张上传失败：\n${errors.join("\n")}`, "err");
		}
	} finally {
		galleryUploading = false;
		$("btnPickGalleryImg").disabled = false;
		statusEl.textContent = "";
		statusEl.classList.add("hidden");
	}
}

const galleryDrop = $("galleryDrop");
galleryDrop.addEventListener("click", () => $("galleryImgInput").click());
galleryDrop.addEventListener("dragover", (e) => {
	e.preventDefault();
	galleryDrop.classList.add("over");
});
galleryDrop.addEventListener("dragleave", () =>
	galleryDrop.classList.remove("over"),
);
galleryDrop.addEventListener("drop", (e) => {
	e.preventDefault();
	galleryDrop.classList.remove("over");
	uploadGalleryFiles(e.dataTransfer.files);
});

$("btnPickGalleryImg").onclick = () => $("galleryImgInput").click();
$("galleryImgInput").onchange = (e) => {
	uploadGalleryFiles(e.target.files);
	e.target.value = "";
};

document.addEventListener("paste", (e) => {
	if ($("tab-gallery").classList.contains("hidden")) return;
	const files = [...(e.clipboardData?.files || [])].filter((f) =>
		f.type.startsWith("image/"),
	);
	if (!files.length) return;
	e.preventDefault();
	uploadGalleryFiles(files);
});

$("galleryPhotos").addEventListener("click", async (e) => {
	const btn = e.target.closest("[data-act]");
	if (!btn || !curAlbum?.originalId) return;
	const card = btn.closest(".photo-card");
	const file = card.dataset.file;
	const photoUrl = card.dataset.url;
	const act = btn.dataset.act;
	if (act === "cover") {
		$("g-cover").value = photoUrl;
		try {
			await saveCurrentAlbum(`已将 ${file} 设为封面`);
		} catch (err) {
			toast(err.message, "err");
		}
		return;
	}
	if (act === "del") {
		if (!confirm(`确定永久删除照片 ${file} ？`)) return;
		try {
			const albumId = curAlbum.originalId;
			await post("/api/gallery/photo/delete", { id: albumId, file });
			const [freshState, freshAlbum] = await Promise.all([
				api("/api/state"),
				api(`/api/gallery?id=${encodeURIComponent(albumId)}`),
			]);
			state = freshState;
			savedAdsKey = normAds(state.ads);
			curAlbum.photos = freshAlbum.photos;
			curAlbum.effectiveCover = freshAlbum.effectiveCover;
			// 如果后端清掉了失效的封面字段，同步更新输入框
			if (!freshAlbum.cover && $("g-cover").value.trim() === photoUrl) {
				$("g-cover").value = "";
			}
			renderGit();
			renderAlbumList();
			renderGalleryPhotos();
			toast(`已删除 ${file}`, "ok");
		} catch (err) {
			toast(err.message, "err");
		}
	}
});

/* -------------------------------- 友链 -------------------------------- */

function renderFriends() {
	$("friendCount").textContent = `${state.friends.length} 条`;
	const rows = state.friends.map(
		(f, i) => `<div class="friend-row${f.enabled ? "" : " off"}" data-i="${i}">
			<div class="friend-head">
				<img src="${esc(f.imgurl)}" alt="" />
				<strong class="grow">${esc(f.title || "(未命名)")}</strong>
				<button type="button" class="btn" data-act="up">↑</button>
				<button type="button" class="btn" data-act="down">↓</button>
				<button type="button" class="btn danger" data-act="del">删除</button>
			</div>
			<div class="grid2">
				<div class="field"><label>站名 *<input type="text" data-k="title" value="${esc(f.title)}" /></label></div>
				<div class="field"><label>站点地址 *<input type="text" data-k="siteurl" value="${esc(f.siteurl)}" /></label></div>
				<div class="field"><label>头像图 URL<input type="text" data-k="imgurl" value="${esc(f.imgurl)}" /></label></div>
				<div class="field"><label>描述<input type="text" data-k="desc" value="${esc(f.desc)}" /></label></div>
				<div class="field"><label>标签（逗号分隔）<input type="text" data-k="tags" value="${esc((f.tags || []).join(", "))}" /></label></div>
				<div class="field"><label>权重（越大越靠前）<input type="number" data-k="weight" value="${Number(f.weight || 0)}" /></label></div>
			</div>
			<label class="inline"><input type="checkbox" data-k="enabled" ${f.enabled ? "checked" : ""} /> 启用</label>
		</div>`,
	);
	$("friendList").innerHTML =
		rows.join("") || '<p class="hint">还没有友链，点右上角「添加一条」。</p>';
	// 头像挂了就藏掉，免得一堆碎图标
	for (const img of $("friendList").querySelectorAll(".friend-head img")) {
		img.addEventListener("error", () => {
			img.style.visibility = "hidden";
		});
	}
}

function collectFriends() {
	return [...document.querySelectorAll(".friend-row")].map((row) => {
		const get = (k) => row.querySelector(`[data-k="${k}"]`);
		return {
			title: get("title").value,
			siteurl: get("siteurl").value,
			imgurl: get("imgurl").value,
			desc: get("desc").value,
			tags: get("tags")
				.value.split(",")
				.map((t) => t.trim())
				.filter(Boolean),
			weight: Number(get("weight").value),
			enabled: get("enabled").checked,
		};
	});
}

$("friendList").addEventListener("click", (e) => {
	const btn = e.target.closest("[data-act]");
	if (!btn) return;
	const i = Number(btn.closest(".friend-row").dataset.i);
	// 先从 DOM 收一遍，把用户尚未保存的编辑一起带上，否则增删会丢输入
	const list = collectFriends();
	const act = btn.dataset.act;
	if (act === "del") {
		if (!confirm(`删除友链「${list[i].title || ""}」？`)) return;
		list.splice(i, 1);
	} else if (act === "up" && i > 0) {
		[list[i - 1], list[i]] = [list[i], list[i - 1]];
	} else if (act === "down" && i < list.length - 1) {
		[list[i + 1], list[i]] = [list[i], list[i + 1]];
	}
	state.friends = list;
	renderFriends();
});

$("btnAddFriend").onclick = () => {
	state.friends = [
		...collectFriends(),
		{
			title: "",
			siteurl: "",
			imgurl: "",
			desc: "",
			tags: [],
			weight: 0,
			enabled: true,
		},
	];
	renderFriends();
};

$("btnSaveFriends").onclick = async () => {
	try {
		const r = await post("/api/friends/save", { friends: collectFriends() });
		await reload();
		toast(`已保存 ${r.count} 条友链`, "ok");
	} catch (err) {
		toast(err.message, "err");
	}
};

/* -------------------------------- 广告 -------------------------------- */

// 侧边栏广告位。数据写 src/config/ads.json，由 src/config/sidebarConfig.ts
// 翻译成主题原本的 AdConfig —— 广告组件本身没改过。
//
// 有意不暴露 displayCount（每人限看 N 次）：它的计数键是每次渲染随机生成的
// widgetId，按页面各算一份、每次构建全体重置、swup 翻页还会重复计数，限不住，
// 后端固定写 -1。

const AD_SIDES = [
	["right", "右侧栏"],
	["left", "左侧栏"],
	["mobile", "移动端底部"],
];
const AD_POSITIONS = [
	["top", "栏顶（固定在顶部）"],
	["sticky", "栏底（跟随页面滚动）"],
];

const options = (list, cur) =>
	list
		.map(
			([v, t]) =>
				`<option value="${v}"${v === cur ? " selected" : ""}>${t}</option>`,
		)
		.join("");

function renderAds() {
	const live = state.ads.filter((a) => a.enabled).length;
	$("adCount").textContent = state.ads.length
		? `${state.ads.length} 条，${live} 条已上线`
		: "";

	const rows = state.ads.map(
		(a, i) => `<div class="ad-row${a.enabled ? "" : " off"}" data-i="${i}">
			<div class="ad-head">
				${a.imgSrc ? `<img src="${esc(a.imgSrc)}" alt="" />` : ""}
				<strong class="grow">${esc(a.note || a.title || "(未命名广告位)")}</strong>
				<span class="ad-badge${a.enabled ? " on" : ""}">${a.enabled ? "已上线" : "未上线"}</span>
				<button type="button" class="btn" data-act="up">↑</button>
				<button type="button" class="btn" data-act="down">↓</button>
				<button type="button" class="btn danger" data-act="del">删除</button>
			</div>
			<div class="grid2">
				<div class="field"><label>备注（不会显示在网站上，但仓库是公开的，GitHub 上谁都看得到）<input type="text" data-k="note" value="${esc(a.note)}" placeholder="例：某某云 8 月，到期 9/30" /></label></div>
				<div class="field"><label>放哪一栏<select data-k="side">${options(AD_SIDES, a.side)}</select></label></div>
				<div class="field"><label>标题栏文字<input type="text" data-k="title" value="${esc(a.title)}" /></label></div>
				<div class="field"><label>位置<select data-k="position">${options(AD_POSITIONS, a.position)}</select></label></div>
			</div>
			<div class="field"><label>说明文字（留空则不显示）<textarea data-k="content" rows="2">${esc(a.content)}</textarea></label></div>
			<div class="grid2">
				<div class="field">
					<label>图片地址（留空 = 纯文字广告）<input type="text" data-k="imgSrc" value="${esc(a.imgSrc)}" /></label>
					<div class="imgdir">
						<button type="button" class="btn" data-act="pick">上传图片</button>
						<span class="hint">转 AVIF；GIF / SVG 原样保留</span>
					</div>
				</div>
				<div class="field"><label>点图片跳转到<input type="text" data-k="imgLink" value="${esc(a.imgLink)}" /></label></div>
				<div class="field"><label>图片替代文字<input type="text" data-k="imgAlt" value="${esc(a.imgAlt)}" /></label></div>
				<div class="field"><label>按钮文字（和按钮链接要么都填、要么都空）<input type="text" data-k="linkText" value="${esc(a.linkText)}" /></label></div>
				<div class="field"><label>按钮链接<input type="text" data-k="linkUrl" value="${esc(a.linkUrl)}" /></label></div>
			</div>
			<div class="checks">
				<label><input type="checkbox" data-k="enabled" ${a.enabled ? "checked" : ""} /> 上线</label>
				<label><input type="checkbox" data-k="showTitle" ${a.showTitle ? "checked" : ""} /> 显示标题栏</label>
				<label><input type="checkbox" data-k="closable" ${a.closable ? "checked" : ""} /> 可关闭</label>
				<label><input type="checkbox" data-k="fullBleed" ${a.fullBleed ? "checked" : ""} /> 图片顶满卡片</label>
			</div>
		</div>`,
	);
	$("adList").innerHTML =
		rows.join("") || '<p class="hint">还没有广告位，点右上角「添加一条」。</p>';
	// 图挂了就藏掉，免得留一堆碎图标
	for (const img of $("adList").querySelectorAll(".ad-head img")) {
		img.addEventListener("error", () => {
			img.style.visibility = "hidden";
		});
	}
}

function collectAds() {
	return [...document.querySelectorAll(".ad-row")].map((row) => {
		const v = (k) => row.querySelector(`[data-k="${k}"]`).value;
		const on = (k) => row.querySelector(`[data-k="${k}"]`).checked;
		return {
			note: v("note"),
			enabled: on("enabled"),
			side: v("side"),
			position: v("position"),
			showTitle: on("showTitle"),
			title: v("title"),
			content: v("content"),
			imgSrc: v("imgSrc"),
			imgAlt: v("imgAlt"),
			imgLink: v("imgLink"),
			linkText: v("linkText"),
			linkUrl: v("linkUrl"),
			closable: on("closable"),
			fullBleed: on("fullBleed"),
		};
	});
}

// 「上传图片」按的是哪一行。文件选择框全局共用一个，从弹出到 onchange 之间
// 没法把行号带过去，只能先记下来。
let adPickRow = -1;

$("adList").addEventListener("click", (e) => {
	const btn = e.target.closest("[data-act]");
	if (!btn) return;
	const i = Number(btn.closest(".ad-row").dataset.i);
	const act = btn.dataset.act;
	if (act === "pick") {
		adPickRow = i;
		$("adImgInput").click();
		return;
	}
	// 先从 DOM 收一遍，把用户尚未保存的编辑一起带上，否则增删会丢输入
	const list = collectAds();
	if (act === "del") {
		if (!confirm(`删除广告位「${list[i].note || list[i].title || ""}」？`)) {
			return;
		}
		list.splice(i, 1);
	} else if (act === "up" && i > 0) {
		[list[i - 1], list[i]] = [list[i], list[i - 1]];
	} else if (act === "down" && i < list.length - 1) {
		[list[i + 1], list[i]] = [list[i], list[i + 1]];
	}
	state.ads = list;
	renderAds();
});

$("adImgInput").onchange = async (e) => {
	const file = e.target.files[0];
	e.target.value = "";
	if (!file || adPickRow < 0) return;
	const i = adPickRow;
	adPickRow = -1;
	try {
		const data = await readDataUrl(file);
		const r = await post("/api/upload", {
			kind: "ad",
			slug: "",
			dir: "",
			filename: file.name,
			data,
		});
		const list = collectAds();
		if (!list[i]) return;
		list[i].imgSrc = r.markdown;
		state.ads = list;
		renderAds();
		toast(`已上传 ${r.markdown} ${sizeNote(r)}`, "ok");
	} catch (err) {
		toast(err.message, "err");
	}
};

$("btnAddAd").onclick = () => {
	state.ads = [
		...collectAds(),
		{
			note: "",
			enabled: false, // 新建的默认不上线，填完再勾
			side: "right",
			position: "top",
			showTitle: true,
			title: "赞助",
			content: "",
			imgSrc: "",
			imgAlt: "",
			imgLink: "",
			linkText: "",
			linkUrl: "",
			closable: true,
			fullBleed: false,
		},
	];
	renderAds();
};

$("btnSaveAds").onclick = async () => {
	try {
		const r = await post("/api/ads/save", { ads: collectAds() });
		await reload();
		toast(`已保存 ${r.count} 条广告位，其中 ${r.enabled} 条已上线`, "ok");
	} catch (err) {
		toast(err.message, "err");
	}
};

// 广告预览不能照抄文章、动态那两个直接挂 href 的 <a>。广告有三种「明明配好了却
// 看不见」的情况：没勾「上线」（sidebarConfig.ts 的 adsFor 按 enabled 过滤，压根
// 不进侧边栏）、改了没保存（dev server 读的是磁盘上的 ads.json）、side 选了
// mobile（只在 <768px 的移动端底部渲染）。直接开一个空页面只会让人以为预览坏了。
// 函数声明而不是箭头函数：reload() 也要用它拍快照，声明会被提升。
function normAds(list) {
	return JSON.stringify(
		list.map((a) =>
			Object.fromEntries(
				Object.entries(a)
					.sort(([x], [y]) => (x < y ? -1 : 1))
					.map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]),
			),
		),
	);
}

$("btnPreviewAds").onclick = () => {
	const list = collectAds();
	const live = list.filter((a) => a.enabled);
	if (!live.length) {
		toast(
			"没有已上线的广告位，页面上不会出现广告——先勾上「上线」再预览",
			"err",
		);
		return;
	}
	if (normAds(list) !== savedAdsKey) {
		toast("有改动还没保存，预览到的会是上次保存的结果——先点「保存」", "err");
		return;
	}
	if (live.every((a) => a.side === "mobile")) {
		toast("已上线的广告都在移动端底部，浏览器窗口要窄于 768px 才看得到", "ok");
	}
	window.open("http://localhost:4321/", "_blank", "noopener");
};

/* -------------------------------- 发布 -------------------------------- */

// 按当前 git 状态填发布对话框。内容没有新改动、只剩上次推送失败留下的提交时
// 切到「补推」：不再要提交信息，按钮直接叫「推送」。
function fillPublishDialog() {
	const g = state.git;
	const pending = g.unpushed || [];
	$("commitWrap").classList.toggle("hidden", g.clean);
	$("filesWrap").classList.toggle("hidden", g.clean);
	$("publishFiles").textContent = g.content.join("\n");
	$("pendingWrap").classList.toggle("hidden", pending.length === 0);
	$("publishPending").textContent = pending.join("\n");
	$("othersWrap").classList.toggle("hidden", g.others.length === 0);
	$("publishOthers").textContent = g.others.join("\n");
	$("btnDoPublish").textContent = g.clean ? "推送" : "提交并推送";
}

$("btnPublish").onclick = async () => {
	try {
		state.git = await api("/api/git");
		renderGit();
		if (state.git.clean && !(state.git.unpushed || []).length) {
			toast("没有需要发布的内容改动", "err");
			return;
		}
		fillPublishDialog();
		$("errorWrap").classList.add("hidden");
		$("commitMsg").value = "content: 更新文章 / 动态 / 相册 / 友链";
		$("publishDlg").showModal();
	} catch (err) {
		toast(err.message, "err");
	}
};

$("btnCancelPublish").onclick = () => $("publishDlg").close();

$("btnDoPublish").onclick = async () => {
	const btn = $("btnDoPublish");
	btn.disabled = true;
	btn.textContent = "推送中…";
	$("errorWrap").classList.add("hidden");
	try {
		const r = await post("/api/git/publish", { message: $("commitMsg").value });
		$("publishDlg").close();
		toast(`已推送 ${r.files.length} 个文件，Cloudflare 开始部署`, "ok");
		await reload().catch((err) => toast(`刷新失败：${err.message}`, "err"));
	} catch (err) {
		// 错误留在对话框里，比几秒就消失的 toast 好读。推送失败时提交通常已经
		// 落在本地，重新取一次状态，对话框就切到「补推」，处理好再点一次即可。
		$("publishError").textContent = err.message;
		$("errorWrap").classList.remove("hidden");
		const fresh = await api("/api/git").catch(() => null);
		if (fresh) {
			state.git = fresh;
			renderGit();
		}
	} finally {
		btn.disabled = false;
		fillPublishDialog();
	}
};

/* -------------------------------- 切页 -------------------------------- */

function switchTab(targetName) {
	for (const t of document.querySelectorAll(".tab")) {
		t.classList.toggle("on", t.dataset.tab === targetName);
	}
	for (const name of [
		"posts",
		"dynamics",
		"gallery",
		"friends",
		"ads",
		"analytics",
	]) {
		$(`tab-${name}`).classList.toggle("hidden", name !== targetName);
	}
	if (
		targetName === "gallery" &&
		!curAlbum &&
		(state.gallery || []).length > 0
	) {
		openAlbum(state.gallery[0].id);
	}
	if (targetName === "analytics" && window.ADMIN_ANALYTICS?.onEnter) {
		window.ADMIN_ANALYTICS.onEnter();
	}
}

for (const tab of document.querySelectorAll(".tab")) {
	tab.onclick = () => switchTab(tab.dataset.tab);
}

window.ADMIN_HELPERS = {
	api,
	post,
	toast,
	esc,
	switchTab,
	openPostInEditor: async (slug) => {
		switchTab("posts");
		await openPost(slug);
	},
};

$("btnReload").onclick = () => {
	reload().then(() => {
		if (
			!$("tab-analytics").classList.contains("hidden") &&
			window.ADMIN_ANALYTICS?.refresh
		) {
			window.ADMIN_ANALYTICS.refresh();
		}
		toast("已刷新", "ok");
	});
};

// Ctrl/Cmd+S 保存当前页签的内容
document.addEventListener("keydown", (e) => {
	if (!(e.ctrlKey || e.metaKey) || e.key !== "s") return;
	e.preventDefault();
	if (!$("tab-posts").classList.contains("hidden")) $("btnSavePost").click();
	else if (!$("tab-dynamics").classList.contains("hidden"))
		$("btnSaveDyn").click();
	else if (!$("tab-gallery").classList.contains("hidden"))
		$("btnSaveAlbum").click();
	else if (!$("tab-friends").classList.contains("hidden"))
		$("btnSaveFriends").click();
	else if (!$("tab-ads").classList.contains("hidden")) $("btnSaveAds").click();
});

reload().catch((err) => toast(`加载失败：${err.message}`, "err"));
