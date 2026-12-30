// 本地内容后台 —— 数据 / GEO·SEO 统计面板前端逻辑
//
// 零第三方依赖：纯原生 JS + SVG 交互图表，跟随主后台亮暗主题变量。

(() => {
	const $ = (id) => document.getElementById(id);
	const H = () => window.ADMIN_HELPERS;

	let report = null;
	let dailyMetric = "pageViews";
	let monthMetric = "pageViews";
	let loadedOnce = false;
	let infraCheckedOnce = false;

	const fmtNum = (n) => Number(n || 0).toLocaleString("zh-CN");
	const fmtBytes = (b) => {
		const v = Number(b || 0);
		if (v >= 1024 * 1024 * 1024)
			return `${(v / 1024 / 1024 / 1024).toFixed(2)} GB`;
		if (v >= 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1)} MB`;
		if (v >= 1024) return `${(v / 1024).toFixed(1)} KB`;
		return `${v} B`;
	};
	const fmtTime = (iso) => {
		if (!iso) return "尚未同步";
		try {
			return new Date(iso).toLocaleString("zh-CN", { hour12: false });
		} catch {
			return iso;
		}
	};
	const deltaBadge = (pct, label) => {
		if (pct === null || pct === undefined) {
			return `<span class="delta flat">${label || "环比"} —</span>`;
		}
		const cls = pct > 0 ? "up" : pct < 0 ? "down" : "flat";
		const sign = pct > 0 ? "+" : "";
		return `<span class="delta ${cls}">${label || "环比"} ${sign}${pct}%</span>`;
	};
	const scoreClass = (s) =>
		s >= 80 ? "score-hi" : s >= 60 ? "score-mid" : "score-lo";

	const catBadge = (cat) => {
		if (cat === "geo_ai") return '<span class="tag-pill geo">AI / GEO</span>';
		if (cat === "seo_search")
			return '<span class="tag-pill seo">SEO 搜索</span>';
		if (cat === "seo_tool")
			return '<span class="tag-pill tool">SEO 工具</span>';
		if (cat === "referral")
			return '<span class="tag-pill tool">社区外链</span>';
		if (cat === "direct") return '<span class="tag-pill">直接访问</span>';
		return '<span class="tag-pill">其他</span>';
	};

	/* ---------------------------- Tooltip 浮层 ---------------------------- */

	const tipEl = $("anChartTip");
	function showTip(evt, html) {
		tipEl.innerHTML = html;
		tipEl.classList.remove("hidden");
		const pad = 14;
		const w = tipEl.offsetWidth;
		const h = tipEl.offsetHeight;
		let x = evt.clientX + pad;
		let y = evt.clientY - h / 2;
		if (x + w > window.innerWidth - 10) x = evt.clientX - w - pad;
		if (y < 10) y = 10;
		if (y + h > window.innerHeight - 10) y = window.innerHeight - h - 10;
		tipEl.style.left = `${x}px`;
		tipEl.style.top = `${y}px`;
	}
	function hideTip() {
		tipEl.classList.add("hidden");
	}

	/* ------------------------------ 数据加载 ------------------------------ */

	async function loadReport(month) {
		const q = month ? `?month=${encodeURIComponent(month)}` : "";
		report = await H().api(`/api/analytics${q}`);
		loadedOnce = true;
		renderAll();
	}

	function renderAll() {
		if (!report) return;
		renderToolbar();
		renderMonthKpis();
		renderDailyChart();
		renderChannelsAndPages();
		renderAttributionAndGeo();
		renderCrawlers();
		renderHistorySection();
		renderPostAudits();
	}

	/* ------------------------------ 顶部控制栏 ------------------------------ */

	function renderToolbar() {
		const { esc } = H();
		const sel = $("anMonthSelect");
		const months = report.months || [];
		if (months.length > 0) {
			sel.innerHTML = months
				.map(
					(m) =>
						`<option value="${esc(m.month)}"${m.month === report.selectedMonth ? " selected" : ""}>${esc(m.month)}${m.isCurrentMonth ? "（本月）" : ""}</option>`,
				)
				.join("");
		} else {
			sel.innerHTML = `<option value="${esc(report.selectedMonth)}">${esc(report.selectedMonth)}</option>`;
		}
		const idx = months.findIndex((m) => m.month === report.selectedMonth);
		$("anPrevMonth").disabled = idx < 0 || idx >= months.length - 1;
		$("anNextMonth").disabled = idx <= 0;

		const metaParts = [];
		if (report.updatedAt)
			metaParts.push(`上次同步：${fmtTime(report.updatedAt)}`);
		else metaParts.push("暂无本地缓存数据");
		if (report.history.totalDays > 0) {
			metaParts.push(
				`已归档 ${report.history.totalDays} 天（${report.history.firstDate} ~ ${report.history.lastDate}）`,
			);
		}
		$("anSyncMeta").textContent = metaParts.join(" · ");

		const clarityLink = $("anClarityLink");
		if (report.config.clarityUrl) {
			clarityLink.href = report.config.clarityUrl;
			clarityLink.classList.remove("hidden");
		} else {
			clarityLink.classList.add("hidden");
		}

		const banner = $("anTokenBanner");
		if (!report.config.hasToken) {
			banner.innerHTML = report.hasData
				? '当前展示的是本地已归档的历史快照。如需一键从 Cloudflare 拉取最新实时数据，请点右上角 <b>「数据源设置」</b> 填入只读 Cloudflare API Token（仅保存于本机 <span class="mono">.admin-data/</span>，绝不提交 Git）。'
				: "尚未配置 Cloudflare API Token 且本地暂无缓存。请点右上角 <b>「数据源设置」</b> 填入只读 Token（需 Account Analytics: Read 与 Zone Analytics: Read）后点击「保存并立即同步」。";
			banner.classList.remove("hidden");
		} else {
			banner.classList.add("hidden");
		}
	}

	/* ------------------------------ 单月 KPI ------------------------------ */

	function renderMonthKpis() {
		const box = $("anMonthKpis");
		const d = report.monthDetail;
		if (!d) {
			box.innerHTML =
				'<div class="an-kpi"><div class="an-kpi-label">暂无访问数据</div><div class="an-kpi-sub">请先点击右上角「同步 Cloudflare 数据」</div></div>';
			return;
		}
		const s = d.summary;
		const crawler = d.crawler;
		const momLabel = s.isCurrentMonth ? "日均环比" : "月环比";
		const pvMom = s.isCurrentMonth ? s.avgDailyPvMomPct : s.pvMomPct;

		const kpis = [
			{
				label: `${s.month} 真实人类访问（RUM）`,
				tag: "真人基准 · 排除爬虫",
				tagCls: "seo",
				val: s.rumPageLoads > 0 ? fmtNum(s.rumPageLoads) : "—",
				sub:
					s.rumPageLoads > 0
						? `有效会话 ${fmtNum(s.rumVisits)} 次（仅统计执行 JS 的浏览器，最贴近真实读者）`
						: "该月超出 RUM 90 天保留期，可看右侧 CDN 历史统计",
			},
			{
				label: `${s.month} CDN 边缘 HTML 浏览`,
				tag: s.isCurrentMonth
					? `前 ${s.days} 天 · 含爬虫`
					: `${s.days} 天 · 含爬虫`,
				tagCls: "",
				val: fmtNum(s.pageViews),
				sub: `日均 ${fmtNum(s.avgDailyPv)} · ${deltaBadge(pvMom, momLabel)}`,
			},
			{
				label: `${s.month} CDN 日 UV 累计（独立 IP）`,
				tag: "含爬虫与资源 · 按日相加",
				tagCls: "",
				val: fmtNum(s.uniques),
				sub: `日均 ${fmtNum(s.avgDailyUv)} · ${deltaBadge(s.uvMomPct, "日均环比")}（跨天访客会重复计入，含 RSS/图片/404 请求）`,
			},
			{
				label: "AI / 搜索爬虫抓取",
				tag: crawler
					? `近 ${crawler.since.slice(5)}~${crawler.until.slice(5)}`
					: "Zone",
				tagCls: "geo",
				val: crawler
					? `${fmtNum(crawler.aiTotal)} / ${fmtNum(crawler.searchTotal)}`
					: `${fmtNum(s.googleBotPv + s.bingBotPv)}`,
				sub: crawler
					? `AI 爬虫 ${fmtNum(crawler.aiTotal)} · 搜索引擎 ${fmtNum(crawler.searchTotal)} · 工具 ${fmtNum(crawler.seoToolTotal)}`
					: `GoogleBot ${fmtNum(s.googleBotPv)} · BingBot ${fmtNum(s.bingBotPv)}`,
			},
			{
				label: "总请求与 CDN 缓存率",
				tag: fmtBytes(s.bytes),
				tagCls: "",
				val: `${s.cacheHitRate}%`,
				sub: `请求 ${fmtNum(s.requests)} · 缓存节省 ${fmtBytes(s.cachedBytes)}`,
			},
			{
				label: "404 异常与安全拦截",
				tag: s.status5xx > 0 ? `5xx: ${s.status5xx}` : "5xx: 0",
				tagCls: s.status5xx > 0 ? "err" : "",
				val: fmtNum(s.status404),
				sub: `404 请求 ${fmtNum(s.status404)} · 403 拦截 ${fmtNum(s.status403)} · 威胁 ${fmtNum(s.threats)}`,
			},
		];

		box.innerHTML = kpis
			.map(
				(k) => `<div class="an-kpi">
					<div class="an-kpi-label"><span>${k.label}</span><span class="tag-pill ${k.tagCls || ""}">${k.tag}</span></div>
					<div class="an-kpi-val">${k.val}</div>
					<div class="an-kpi-sub">${k.sub}</div>
				</div>`,
			)
			.join("");
	}

	/* ---------------------------- 单月每日趋势图 ---------------------------- */

	const DAILY_METRIC_META = {
		pageViews: {
			label: "页面浏览量 (PV)",
			color: "var(--primary)",
			get: (r) => r.pageViews,
			fmt: (v) => fmtNum(v),
		},
		uniques: {
			label: "每日独立 IP (UV)",
			color: "#3b82f6",
			get: (r) => r.uniques,
			fmt: (v) => fmtNum(v),
		},
		rumPageLoads: {
			label: "真实浏览器访问 (RUM)",
			color: "#7c5cff",
			get: (r) => r.rumPageLoads,
			fmt: (v) => fmtNum(v),
		},
		requests: {
			label: "总请求数",
			color: "#0ea5e9",
			get: (r) => r.requests,
			fmt: (v) => fmtNum(v),
		},
		bytes: {
			label: "流量 (MB)",
			color: "#f59e0b",
			get: (r) => Number((r.bytes / 1024 / 1024).toFixed(2)),
			fmt: (v) => `${v} MB`,
		},
		status404: {
			label: "404 错误请求",
			color: "var(--danger)",
			get: (r) => r.status404,
			fmt: (v) => fmtNum(v),
		},
		bots: {
			label: "爬虫抓取（AI + 搜索）",
			color: "#7c5cff",
			get: (r) => r.botAi + r.botSearch + r.googleBotPv + r.bingBotPv,
			fmt: (v) => fmtNum(v),
		},
	};

	function renderDailyChart() {
		const wrap = $("anDailyChart");
		const d = report.monthDetail;
		if (!d || d.dailySeries.length === 0) {
			wrap.innerHTML = '<p class="hint">暂无单月每日数据</p>';
			return;
		}
		const meta = DAILY_METRIC_META[dailyMetric] || DAILY_METRIC_META.pageViews;
		$("anDailyTitle").textContent = `${d.month} 每日趋势 — ${meta.label}`;

		const rows = d.dailySeries;
		const vals = rows.map(meta.get);
		const maxVal = Math.max(...vals, 1);
		const sumVal = vals.reduce((a, b) => a + b, 0);
		const avgVal = rows.length > 0 ? sumVal / rows.length : 0;
		const peakIdx = vals.indexOf(Math.max(...vals));

		const W = 860;
		const Hh = 240;
		const pad = { top: 24, right: 20, bottom: 34, left: 54 };
		const cw = W - pad.left - pad.right;
		const ch = Hh - pad.top - pad.bottom;

		const xOf = (i) =>
			rows.length === 1
				? pad.left + cw / 2
				: pad.left + (cw * i) / (rows.length - 1);
		const yOf = (v) => pad.top + ch - (v / maxVal) * ch;

		// 网格与 Y 轴刻度
		const gridLines = [0, 0.25, 0.5, 0.75, 1]
			.map((t) => {
				const y = pad.top + ch * (1 - t);
				const v = Math.round(maxVal * t);
				return `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--line)" stroke-dasharray="${t === 0 ? "" : "3,3"}" />
					<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="var(--muted)" font-size="11">${fmtNum(v)}</text>`;
			})
			.join("");

		// 柱子 + 折线 + 面积
		const barW = Math.max(
			4,
			Math.min(20, (cw / Math.max(rows.length, 1)) * 0.55),
		);
		const pts = rows.map((_r, i) => [xOf(i), yOf(vals[i])]);
		const linePath = pts
			.map(
				([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`,
			)
			.join(" ");
		const areaPath =
			pts.length > 1
				? `${linePath} L${pts[pts.length - 1][0].toFixed(1)},${(pad.top + ch).toFixed(1)} L${pts[0][0].toFixed(1)},${(pad.top + ch).toFixed(1)} Z`
				: "";

		const avgY = yOf(avgVal);
		const avgLine = `<line x1="${pad.left}" y1="${avgY.toFixed(1)}" x2="${W - pad.right}" y2="${avgY.toFixed(1)}" stroke="${meta.color}" stroke-opacity="0.5" stroke-dasharray="5,4" />
			<text x="${W - pad.right}" y="${Math.max(12, avgY - 4).toFixed(1)}" text-anchor="end" fill="${meta.color}" font-size="11">日均 ${meta.fmt(Number(avgVal.toFixed(1)))}</text>`;

		const bars = rows
			.map((r, i) => {
				const x = xOf(i);
				const y = yOf(vals[i]);
				const bh = Math.max(1, pad.top + ch - y);
				const showLabel =
					rows.length <= 16 ||
					i === 0 ||
					i === rows.length - 1 ||
					r.day % 3 === 1;
				return `<g class="an-day-pt" data-i="${i}" style="cursor:pointer">
					<rect x="${(x - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${meta.color}" fill-opacity="0.22" />
					<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${i === peakIdx && vals[i] > 0 ? 4.5 : 3}" fill="${meta.color}" />
					<rect x="${(x - cw / Math.max(rows.length, 1) / 2).toFixed(1)}" y="${pad.top}" width="${(cw / Math.max(rows.length, 1)).toFixed(1)}" height="${ch}" fill="transparent" />
					${showLabel ? `<text x="${x.toFixed(1)}" y="${Hh - 10}" text-anchor="middle" fill="var(--muted)" font-size="11">${r.day}日</text>` : ""}
				</g>`;
			})
			.join("");

		const peakTag =
			vals[peakIdx] > 0
				? `<text x="${pts[peakIdx][0].toFixed(1)}" y="${Math.max(13, pts[peakIdx][1] - 8).toFixed(1)}" text-anchor="middle" fill="${meta.color}" font-size="11" font-weight="600">峰值 ${meta.fmt(vals[peakIdx])}</text>`
				: "";

		wrap.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="${d.month} 每日趋势">
			${gridLines}
			${areaPath ? `<path d="${areaPath}" fill="${meta.color}" fill-opacity="0.08" />` : ""}
			${pts.length > 1 ? `<path d="${linePath}" fill="none" stroke="${meta.color}" stroke-width="2" />` : ""}
			${avgLine}
			${bars}
			${peakTag}
		</svg>`;

		for (const g of wrap.querySelectorAll(".an-day-pt")) {
			g.addEventListener("mousemove", (evt) => {
				const r = rows[Number(g.dataset.i)];
				const hitRate =
					r.requests > 0
						? ((r.cachedRequests / r.requests) * 100).toFixed(1)
						: "0";
				showTip(
					evt,
					`<strong>${r.date}</strong><br/>` +
						`PV：<b>${fmtNum(r.pageViews)}</b> · UV：<b>${fmtNum(r.uniques)}</b><br/>` +
						`真实访问 (RUM)：${fmtNum(r.rumPageLoads)}（会话 ${fmtNum(r.rumVisits)}）<br/>` +
						`请求：${fmtNum(r.requests)}（缓存 ${hitRate}%）· 流量：${fmtBytes(r.bytes)}<br/>` +
						`404：${fmtNum(r.status404)} · 威胁：${fmtNum(r.threats)}<br/>` +
						`爬虫：AI ${fmtNum(r.botAi)} / 搜索 ${fmtNum(r.botSearch)}（G:${r.googleBotPv} B:${r.bingBotPv}）`,
				);
			});
			g.addEventListener("mouseleave", hideTip);
		}
	}

	/* ------------------------ GEO/SEO 渠道与着陆页 ------------------------ */

	function renderChannelsAndPages() {
		const { esc } = H();
		const d = report.monthDetail;
		const chBox = $("anChannelPanel");
		const pgBox = $("anTopPagesPanel");
		if (!d) {
			chBox.innerHTML = '<p class="hint">暂无渠道数据</p>';
			pgBox.innerHTML = '<p class="hint">暂无页面数据</p>';
			return;
		}
		$("anRumScopeHint").textContent = d.rumScopeLabel || "";

		const chMap = Object.fromEntries(d.channels.map((c) => [c.category, c]));
		const totalExt = d.channels.reduce((s, c) => s + c.count, 0);
		if (totalExt === 0) {
			chBox.innerHTML =
				'<p class="hint">当前月份暂无 Cloudflare Web Analytics（RUM）渠道记录。同步最新数据后即可看到搜索与 AI 引流细分。</p>';
		} else {
			const barSegs = [
				["seo_search", "ch-seo"],
				["geo_ai", "ch-geo"],
				["referral", "ch-ref"],
				["direct", "ch-dir"],
			]
				.map(([k, cls]) => {
					const sh = chMap[k]?.share || 0;
					return sh > 0
						? `<div class="${cls}" style="width:${sh}%" title="${chMap[k].label} ${sh}%"></div>`
						: "";
				})
				.join("");

			const legend = [
				["seo_search", "#17a67f"],
				["geo_ai", "#7c5cff"],
				["referral", "#3b82f6"],
				["direct", "#94a3b8"],
			]
				.map(([k, color]) => {
					const c = chMap[k];
					return `<span><span class="ch-dot" style="background:${color}"></span>${esc(c.label)}：<b>${c.share}%</b>（${fmtNum(c.count)}）</span>`;
				})
				.join("");

			const refRows = d.topReferers
				.map(
					(r) => `<tr>
						<td>${catBadge(r.category)} <strong>${esc(r.label)}</strong>${r.host && r.host !== r.label && r.host !== "(direct)" ? ` <span class="hint mono">${esc(r.host)}</span>` : ""}</td>
						<td class="num">${fmtNum(r.count)}</td>
						<td class="num">${fmtNum(r.visits)}</td>
					</tr>`,
				)
				.join("");

			chBox.innerHTML = `<div class="channel-bar">${barSegs}</div>
				<div class="channel-legend">${legend}</div>
				<table class="an-table">
					<thead><tr><th>来源渠道 / 域名</th><th class="num">浏览量</th><th class="num">会话</th></tr></thead>
					<tbody>${refRows || '<tr><td colspan="3" class="hint">暂无外部引流</td></tr>'}</tbody>
				</table>`;
		}

		if (d.topPages.length === 0) {
			pgBox.innerHTML = '<p class="hint">暂无热门页面记录</p>';
		} else {
			const maxC = Math.max(...d.topPages.map((p) => p.count), 1);
			pgBox.innerHTML = d.topPages
				.map((p) => {
					const w = Math.max(3, Math.round((p.count / maxC) * 100));
					const titleHtml = p.slug
						? `<a href="#" class="an-edit-post" data-slug="${esc(p.slug)}" title="点击编辑文章">${esc(p.title)}</a>`
						: `<span>${esc(p.title)}</span>`;
					return `<div class="bar-row">
						<div class="bar-row-top">
							<div class="bar-row-title">${titleHtml} <span class="hint mono">${esc(p.path)}</span></div>
							<span class="mono" style="white-space:nowrap"><b>${fmtNum(p.count)}</b> PV · ${fmtNum(p.visits)} 会话（${p.share}%）</span>
						</div>
						<div class="bar-track"><div class="bar-fill" style="width:${w}%"></div></div>
					</div>`;
				})
				.join("");
		}
	}

	/* ------------------------ 渠道归因明细 & 地区设备 ------------------------ */

	function renderAttributionAndGeo() {
		const { esc } = H();
		const d = report.monthDetail;
		const attrBox = $("anAttributionPanel");
		const geoBox = $("anGeoPanel");
		if (!d) {
			attrBox.innerHTML = '<p class="hint">暂无归因明细</p>';
			geoBox.innerHTML = '<p class="hint">暂无地区分布</p>';
			return;
		}

		$("anCountryTitle").textContent = `${d.month} 国家 / 地区与设备分布`;

		if (d.attribution.length === 0) {
			attrBox.innerHTML =
				'<p class="hint">当前时间窗暂无渠道→着陆页归因数据</p>';
		} else {
			attrBox.innerHTML = `<table class="an-table">
				<thead><tr><th>来源</th><th>引流域名</th><th>落地页面</th><th class="num">访问</th><th class="num">会话</th></tr></thead>
				<tbody>${d.attribution
					.map(
						(a) => `<tr>
							<td>${catBadge(a.category)}</td>
							<td><strong>${esc(a.refererLabel)}</strong>${a.referer !== "(direct)" && a.referer !== a.refererLabel ? `<div class="hint mono">${esc(a.referer)}</div>` : ""}</td>
							<td><div>${esc(a.title)}</div><div class="hint mono">${esc(a.path)}</div></td>
							<td class="num">${fmtNum(a.count)}</td>
							<td class="num">${fmtNum(a.visits)}</td>
						</tr>`,
					)
					.join("")}</tbody>
			</table>`;
		}

		// 设备分布 + Zone 单月地区分布 TOP 10
		const devHtml =
			d.devices.length > 0
				? `<div style="margin-bottom:12px">
					<div class="hint" style="margin-bottom:6px">真实访客设备占比（RUM）</div>
					<div style="display:flex;gap:10px;flex-wrap:wrap">
						${d.devices.map((dv) => `<span class="tag-pill seo">${esc(dv.label)} <b>${dv.share}%</b>（${fmtNum(dv.count)}）</span>`).join("")}
					</div>
				</div>`
				: "";

		const cRows = d.countries.slice(0, 10);
		const maxReq = Math.max(...cRows.map((c) => c.requests), 1);
		const countryHtml =
			cRows.length > 0
				? `<div class="hint" style="margin-bottom:8px">${d.month} 请求来源地区 TOP 10（全量 Edge 请求）</div>` +
					cRows
						.map((c) => {
							const w = Math.max(2, Math.round((c.requests / maxReq) * 100));
							return `<div class="bar-row">
								<div class="bar-row-top">
									<span><b>${esc(c.name)}</b> <span class="hint mono">${esc(c.code)}</span></span>
									<span class="mono">${fmtNum(c.requests)} 次（${c.share}%）· ${fmtBytes(c.bytes)}</span>
								</div>
								<div class="bar-track"><div class="bar-fill ref" style="width:${w}%"></div></div>
							</div>`;
						})
						.join("")
				: '<p class="hint">该月暂无地区分布记录</p>';

		geoBox.innerHTML = devHtml + countryHtml;
	}

	/* ------------------------ AI / SEO 爬虫抓取监测 ------------------------ */

	function renderCrawlers() {
		const { esc } = H();
		const box = $("anCrawlerPanel");
		const d = report.monthDetail;
		const c = d?.crawler;
		if (!c) {
			$("anCrawlerScopeHint").textContent = "";
			box.innerHTML =
				'<p class="hint">暂无爬虫抓取快照（点击右上角「同步 Cloudflare 数据」即可拉取近 28 天 AI 与搜索爬虫日志并本地归档）。</p>';
			return;
		}
		$("anCrawlerScopeHint").textContent =
			`统计范围：${c.since} ~ ${c.until}（Free 套餐边缘日志保留 28 天，同步后按月归档于本机）`;

		const summaryCards = `<div class="an-kpis" style="margin-bottom:14px">
			<div class="an-kpi">
				<div class="an-kpi-label"><span>AI / GEO 爬虫抓取</span><span class="tag-pill geo">GEO</span></div>
				<div class="an-kpi-val">${fmtNum(c.aiTotal)}</div>
				<div class="an-kpi-sub">OAI-SearchBot / Claude / Exa / Perplexity 等</div>
			</div>
			<div class="an-kpi">
				<div class="an-kpi-label"><span>搜索引擎爬虫抓取</span><span class="tag-pill seo">SEO</span></div>
				<div class="an-kpi-val">${fmtNum(c.searchTotal)}</div>
				<div class="an-kpi-sub">Googlebot / Bingbot / Yandex / DuckDuckGo 等</div>
			</div>
			<div class="an-kpi">
				<div class="an-kpi-label"><span>SEO 分析工具爬虫</span><span class="tag-pill tool">外链审计</span></div>
				<div class="an-kpi-val">${fmtNum(c.seoToolTotal)}</div>
				<div class="an-kpi-sub">AhrefsBot / SemrushBot / DotBot 等</div>
			</div>
			<div class="an-kpi">
				<div class="an-kpi-label"><span>/llms.txt 抓取次数</span><span class="tag-pill geo">AI 索引</span></div>
				<div class="an-kpi-val">${fmtNum(c.geoFiles.find((f) => f.path === "/llms.txt")?.total || 0)}</div>
				<div class="an-kpi-sub">Sitemap：${fmtNum((c.geoFiles.find((f) => f.path === "/sitemap-index.xml")?.total || 0) + (c.geoFiles.find((f) => f.path === "/sitemap-0.xml")?.total || 0))} 次</div>
			</div>
		</div>`;

		// 左：爬虫排行；右：GEO/SEO 关键索引文件 + 404 TOP
		const maxBot = Math.max(...c.bots.map((b) => b.count), 1);
		const botList = c.bots
			.slice(0, 16)
			.map((b) => {
				const w = Math.max(3, Math.round((b.count / maxBot) * 100));
				const fillCls =
					b.category === "geo_ai"
						? "geo"
						: b.category === "seo_tool"
							? "ref"
							: "";
				return `<div class="bar-row">
					<div class="bar-row-top">
						<div class="bar-row-title">${catBadge(b.category)} <strong>${esc(b.bot)}</strong></div>
						<span class="mono"><b>${fmtNum(b.count)}</b> 次</span>
					</div>
					<div class="bar-track"><div class="bar-fill ${fillCls}" style="width:${w}%"></div></div>
				</div>`;
			})
			.join("");

		const geoFilesHtml = `<table class="an-table" style="margin-bottom:14px">
			<thead><tr><th>索引文件</th><th class="num">总抓取</th><th class="num">AI 爬虫</th><th class="num">搜索爬虫</th><th>主要访问者</th></tr></thead>
			<tbody>${c.geoFiles
				.map(
					(f) => `<tr>
						<td class="mono"><strong>${esc(f.path)}</strong></td>
						<td class="num">${fmtNum(f.total)}</td>
						<td class="num">${fmtNum(f.aiHits)}</td>
						<td class="num">${fmtNum(f.searchHits)}</td>
						<td class="hint">${esc(
							f.topBots
								.slice(0, 3)
								.map((x) => `${x.bot}(${x.count})`)
								.join("、") || "暂无",
						)}</td>
					</tr>`,
				)
				.join("")}</tbody>
		</table>`;

		const nfHtml =
			c.top404s.length > 0
				? `<div class="hint" style="margin-bottom:6px">近 28 天 404 死链 / 探测路径 TOP 10（排查影响 SEO 的失效链接）</div>
				<table class="an-table">
					<thead><tr><th>404 路径</th><th class="num">次数</th></tr></thead>
					<tbody>${c.top404s
						.slice(0, 10)
						.map(
							(x) =>
								`<tr><td class="mono" style="word-break:break-all">${esc(x.path)}</td><td class="num">${fmtNum(x.count)}</td></tr>`,
						)
						.join("")}</tbody>
				</table>`
				: '<p class="hint">近 28 天无 404 错误路径 🎉</p>';

		box.innerHTML =
			summaryCards +
			`<div class="an-grid2">
				<div>
					<div class="hint" style="margin-bottom:8px">各爬虫抓取排行 TOP 16</div>
					${botList || '<p class="hint">暂无爬虫记录</p>'}
				</div>
				<div>
					<div class="hint" style="margin-bottom:6px">GEO / SEO 核心索引文件抓取监控</div>
					${geoFilesHtml}
					${nfHtml}
				</div>
			</div>`;
	}

	/* ------------------------ 历史月度统计分析 ------------------------ */

	const MONTH_METRIC_META = {
		pageViews: {
			label: "月总 PV",
			color: "var(--primary)",
			get: (m) => m.pageViews,
			fmt: (v) => fmtNum(v),
		},
		avgDailyPv: {
			label: "日均 PV",
			color: "#10b981",
			get: (m) => m.avgDailyPv,
			fmt: (v) => fmtNum(v),
		},
		uniques: {
			label: "日 UV 累计（非整月去重）",
			color: "#3b82f6",
			get: (m) => m.uniques,
			fmt: (v) => fmtNum(v),
		},
		rumPageLoads: {
			label: "真实浏览器访问 (RUM)",
			color: "#7c5cff",
			get: (m) => m.rumPageLoads,
			fmt: (v) => fmtNum(v),
		},
		requests: {
			label: "月总请求",
			color: "#0ea5e9",
			get: (m) => m.requests,
			fmt: (v) => fmtNum(v),
		},
		bytes: {
			label: "月流量 (MB)",
			color: "#f59e0b",
			get: (m) => Number((m.bytes / 1024 / 1024).toFixed(1)),
			fmt: (v) => `${v} MB`,
		},
	};

	function renderHistorySection() {
		const { esc } = H();
		const h = report.history;
		const kpiBox = $("anHistoryKpis");
		const chartBox = $("anMonthlyChart");
		const tblBox = $("anMonthlyTable");

		kpiBox.innerHTML = [
			{
				label: "历史累计页面浏览量（PV）",
				tag: `${h.totalDays} 天`,
				val: fmtNum(h.totalPageViews),
				sub:
					h.totalDays > 0
						? `总日均 ${fmtNum(Number((h.totalPageViews / h.totalDays).toFixed(1)))}`
						: "—",
			},
			{
				label: "历史累计独立访客（日 UV 之和）",
				tag: h.firstDate ? `自 ${h.firstDate}` : "—",
				val: fmtNum(h.totalUniques),
				sub: `真实浏览器 RUM 累计 ${fmtNum(h.totalRumPageLoads)} PV / ${fmtNum(h.totalRumVisits)} 会话`,
			},
			{
				label: "历史峰值单日 / 单月 PV",
				tag: "最高纪录",
				val: h.peakDay ? fmtNum(h.peakDay.pageViews) : "—",
				sub: `单日峰值：${h.peakDay ? h.peakDay.date : "—"} · 单月峰值：${h.peakMonth ? `${h.peakMonth.month}（${fmtNum(h.peakMonth.pageViews)}）` : "—"}`,
			},
			{
				label: "历史总请求与缓存效率",
				tag: `命中率 ${h.avgCacheHitRate}%`,
				val: fmtNum(h.totalRequests),
				sub: `总流量 ${fmtBytes(h.totalBytes)} · 缓存节省 ${fmtBytes(h.totalCachedBytes)}`,
			},
		]
			.map(
				(k) => `<div class="an-kpi">
					<div class="an-kpi-label"><span>${k.label}</span><span class="tag-pill">${k.tag}</span></div>
					<div class="an-kpi-val">${k.val}</div>
					<div class="an-kpi-sub">${k.sub}</div>
				</div>`,
			)
			.join("");

		const monthsAsc = [...(report.months || [])].reverse();
		if (monthsAsc.length === 0) {
			chartBox.innerHTML = '<p class="hint">暂无历史月度数据</p>';
			tblBox.innerHTML = "";
			return;
		}

		// 月度对比柱状 SVG 图（点击柱子切换单月！）
		const meta = MONTH_METRIC_META[monthMetric] || MONTH_METRIC_META.pageViews;
		const vals = monthsAsc.map(meta.get);
		const maxVal = Math.max(...vals, 1);
		const W = 860;
		const Hh = 220;
		const pad = { top: 26, right: 20, bottom: 36, left: 56 };
		const cw = W - pad.left - pad.right;
		const ch = Hh - pad.top - pad.bottom;
		const slotW = cw / monthsAsc.length;
		const barW = Math.max(20, Math.min(64, slotW * 0.52));

		const gridLines = [0, 0.25, 0.5, 0.75, 1]
			.map((t) => {
				const y = pad.top + ch * (1 - t);
				return `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--line)" stroke-dasharray="${t === 0 ? "" : "3,3"}" />
					<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="var(--muted)" font-size="11">${fmtNum(Math.round(maxVal * t))}</text>`;
			})
			.join("");

		const bars = monthsAsc
			.map((m, i) => {
				const v = vals[i];
				const cx = pad.left + slotW * (i + 0.5);
				const y = pad.top + ch - (v / maxVal) * ch;
				const bh = Math.max(2, pad.top + ch - y);
				const active = m.month === report.selectedMonth;
				return `<g class="an-month-bar" data-month="${esc(m.month)}" style="cursor:pointer">
					<rect x="${(cx - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="5" fill="${meta.color}" fill-opacity="${active ? "0.95" : "0.42"}" stroke="${active ? "var(--text)" : "none"}" stroke-width="${active ? "1.5" : "0"}" />
					<text x="${cx.toFixed(1)}" y="${Math.max(14, y - 6).toFixed(1)}" text-anchor="middle" fill="var(--text)" font-size="11" font-weight="${active ? "700" : "500"}">${meta.fmt(v)}</text>
					<text x="${cx.toFixed(1)}" y="${Hh - 12}" text-anchor="middle" fill="${active ? "var(--primary)" : "var(--muted)"}" font-size="12" font-weight="${active ? "700" : "400"}">${esc(m.month)}${m.isCurrentMonth ? "*" : ""}</text>
				</g>`;
			})
			.join("");

		chartBox.innerHTML = `<div class="hint" style="margin-bottom:6px">点击任意月份柱子可切换到上方单月详细分析（带 * 为当月进行中数据）</div>
			<svg class="chart-svg" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="历史月度对比图">
				${gridLines}
				${bars}
			</svg>`;

		for (const g of chartBox.querySelectorAll(".an-month-bar")) {
			g.addEventListener("click", () => {
				loadReport(g.dataset.month).catch((err) =>
					H().toast(err.message, "err"),
				);
			});
			g.addEventListener("mousemove", (evt) => {
				const m = monthsAsc.find((x) => x.month === g.dataset.month);
				if (!m) return;
				showTip(
					evt,
					`<strong>${m.month}${m.isCurrentMonth ? "（本月）" : ""}</strong>（${m.days} 天）<br/>` +
						`总 PV：<b>${fmtNum(m.pageViews)}</b> · 日均：${fmtNum(m.avgDailyPv)}<br/>` +
						`日 UV 累计：${fmtNum(m.uniques)} · 真实 RUM：${fmtNum(m.rumPageLoads)}<br/>` +
						`请求：${fmtNum(m.requests)}（缓存 ${m.cacheHitRate}%）· 流量：${fmtBytes(m.bytes)}<br/>` +
						`GoogleBot / BingBot：${m.googleBotPv} / ${m.bingBotPv} · 404：${m.status404}`,
				);
			});
			g.addEventListener("mouseleave", hideTip);
		}

		// 历史月度汇总表
		tblBox.innerHTML = `<table class="an-table">
			<thead>
				<tr>
					<th>月份</th>
					<th class="num">天数</th>
					<th class="num">月总 PV</th>
					<th class="num">日均 PV</th>
					<th class="num">日均环比</th>
					<th class="num">日 UV 累计</th>
					<th class="num">真实 RUM</th>
					<th class="num">总请求</th>
					<th class="num">缓存率</th>
					<th class="num">流量</th>
					<th class="num">404</th>
					<th class="num">G/B 爬虫</th>
					<th class="num">更新内容</th>
					<th></th>
				</tr>
			</thead>
			<tbody>${report.months
				.map(
					(
						m,
					) => `<tr class="${m.month === report.selectedMonth ? "active-row" : ""}">
						<td class="mono"><strong>${esc(m.month)}</strong>${m.isCurrentMonth ? ' <span class="tag-pill seo">本月</span>' : ""}</td>
						<td class="num">${m.days}</td>
						<td class="num"><strong>${fmtNum(m.pageViews)}</strong></td>
						<td class="num">${fmtNum(m.avgDailyPv)}</td>
						<td class="num">${deltaBadge(m.avgDailyPvMomPct, "")}</td>
						<td class="num">${fmtNum(m.uniques)}</td>
						<td class="num">${m.rumPageLoads > 0 ? `${fmtNum(m.rumPageLoads)} / ${fmtNum(m.rumVisits)}` : "—"}</td>
						<td class="num">${fmtNum(m.requests)}</td>
						<td class="num">${m.cacheHitRate}%</td>
						<td class="num">${fmtBytes(m.bytes)}</td>
						<td class="num">${fmtNum(m.status404)}</td>
						<td class="num">${m.googleBotPv} / ${m.bingBotPv}</td>
						<td class="num">${m.postsPublished} 文 / ${m.dynamicsPublished} 动</td>
						<td><button type="button" class="btn btn-xs an-pick-month" data-month="${esc(m.month)}">查看</button></td>
					</tr>`,
				)
				.join("")}</tbody>
		</table>`;
	}

	/* ------------------------ 站内文章 GEO/SEO 体检 ------------------------ */

	function renderPostAudits() {
		const { esc } = H();
		const ov = report.contentOverview;
		$("anAuditSummary").textContent =
			`已发布 ${ov.publishedPosts} 篇（草稿 ${ov.draftPosts} 篇）· 平均 SEO ${ov.avgSeoScore} 分 · 平均 GEO ${ov.avgGeoScore} 分`;

		const rows = (report.postAudits || [])
			.map((p) => {
				const issuesHtml =
					p.issues.length > 0
						? `<div class="audit-issues">${p.issues
								.map(
									(is) =>
										`<div class="${is.level === "warn" ? "audit-issue-warn" : "audit-issue-tip"}">${is.level === "warn" ? "⚠ " : "· "}${esc(is.text)}</div>`,
								)
								.join("")}</div>`
						: '<span class="tag-pill ok">各项指标优秀</span>';
				const postUrl = `${report.config.siteUrl.replace(/\/+$/, "")}/posts/${p.slug}/`;
				return `<tr>
					<td>
						<div><strong>${esc(p.title)}</strong>${p.draft ? ' <span class="badge draft">草稿</span>' : ""}</div>
						<div class="hint mono">/posts/${esc(p.slug)}/ · ${p.words} 字 · ${p.headingCount} 标题 · 发布 ${esc(p.published)}${p.updated ? ` / 更新 ${esc(p.updated)}` : ""}</div>
					</td>
					<td class="num"><span class="score-pill ${scoreClass(p.seoScore)}">${p.seoScore}</span></td>
					<td class="num"><span class="score-pill ${scoreClass(p.geoScore)}">${p.geoScore}</span></td>
					<td class="num">${p.rumPageLoads90d > 0 ? `<b>${fmtNum(p.rumPageLoads90d)}</b><div class="hint">${fmtNum(p.rumVisits90d)} 会话</div>` : '<span class="hint">0</span>'}</td>
					<td>${issuesHtml}</td>
					<td style="white-space:nowrap">
						<button type="button" class="btn btn-xs an-edit-post" data-slug="${esc(p.slug)}">去编辑</button>
						${!p.draft ? `<button type="button" class="btn btn-xs an-push-url" data-url="${esc(postUrl)}" title="通过 IndexNow 推送该文章到 Bing / Yandex">推收录</button>` : ""}
					</td>
				</tr>`;
			})
			.join("");

		$("anPostAuditPanel").innerHTML = `<table class="an-table">
			<thead>
				<tr>
					<th>文章与结构概况</th>
					<th class="num">SEO 评分</th>
					<th class="num">GEO 评分</th>
					<th class="num">90天真实PV</th>
					<th>优化建议</th>
					<th>操作</th>
				</tr>
			</thead>
			<tbody>${rows || '<tr><td colspan="6" class="hint">暂无文章</td></tr>'}</tbody>
		</table>`;
	}

	/* ------------------------ 线上基础设施自检 ------------------------ */

	async function runInfraCheck(silent) {
		const btn = $("anBtnInfraCheck");
		const panel = $("anInfraPanel");
		btn.disabled = true;
		btn.textContent = "检测中…";
		try {
			const res = await H().post("/api/analytics/infra-check");
			infraCheckedOnce = true;
			const { esc } = H();
			const blockedAi = res.robots.bots.filter(
				(b) => b.category === "geo_ai" && !b.allowed,
			);
			const blockedSeo = res.robots.bots.filter(
				(b) => b.category === "seo_search" && !b.allowed,
			);

			const warnHtml =
				res.robots.managedByCloudflare &&
				(blockedAi.length > 0 || blockedSeo.length > 0)
					? `<div class="an-banner" style="margin-bottom:10px">
						<b>检测到 Cloudflare 托管 robots.txt 正在拦截部分 GEO / SEO 爬虫：</b>
						${blockedSeo.length ? `搜索引擎（${blockedSeo.map((b) => b.bot).join("、")}）` : ""}
						${blockedSeo.length && blockedAi.length ? " 与 " : ""}
						${blockedAi.length ? `AI 爬虫（${blockedAi.map((b) => b.bot).join("、")}）` : ""}
						被设为 <span class="mono">Disallow: /</span>。如果目标是最大化 GEO / SEO 收录，请到 Cloudflare 控制台 → <b>AI Crawl Control / Bots → Manage robots.txt</b> 关闭托管拦截或放行对应爬虫。
					</div>`
					: "";

			const cards = `<div class="infra-grid">
				<div class="infra-card">
					<span class="hint">robots.txt</span>
					<strong>${res.robots.ok ? "HTTP 200 正常" : `异常 HTTP ${res.robots.status}`}</strong>
					<span class="hint">${res.robots.hasSitemap ? "已声明 Sitemap" : "缺少 Sitemap"} · ${res.robots.managedByCloudflare ? "CF 托管注入" : "源站直出"}</span>
				</div>
				<div class="infra-card">
					<span class="hint">/llms.txt（AI 目录）</span>
					<strong>${res.llmsTxt.ok ? `正常 · 收录 ${res.llmsTxt.postLinkCount} 篇` : `异常 HTTP ${res.llmsTxt.status}`}</strong>
					<span class="hint">${fmtBytes(res.llmsTxt.bytes)}</span>
				</div>
				<div class="infra-card">
					<span class="hint">/llms-full.txt（AI 全文）</span>
					<strong>${res.llmsFullTxt?.ok ? "HTTP 200 正常" : `异常 HTTP ${res.llmsFullTxt?.status ?? 0}`}</strong>
					<span class="hint">${res.llmsFullTxt?.ok ? fmtBytes(res.llmsFullTxt.bytes) : "部署上线后生效"}</span>
				</div>
				<div class="infra-card">
					<span class="hint">/sitemap-index.xml</span>
					<strong>${res.sitemap.ok ? `正常 · ${res.sitemap.urlCount} 个 URL` : `异常 HTTP ${res.sitemap.status}`}</strong>
					<span class="hint">供 Google / Bing 索引</span>
				</div>
				<div class="infra-card">
					<span class="hint">/rss.xml</span>
					<strong>${res.rss.ok ? `正常 · ${res.rss.itemCount} 条内容` : `异常 HTTP ${res.rss.status}`}</strong>
					<span class="hint">RSS 订阅与聚合收录</span>
				</div>
				<div class="infra-card">
					<span class="hint">IndexNow Key 校验</span>
					<strong>${res.indexNow.ok ? "校验通过" : `异常 HTTP ${res.indexNow.status}`}</strong>
					<span class="hint">支持 Bing / Yandex 秒级推送</span>
				</div>
			</div>`;

			const botChips = `<div class="hint">线上 robots.txt 爬虫放行矩阵（检测时间：${fmtTime(res.checkedAt)}）</div>
				<div class="bot-chips">${res.robots.bots
					.map(
						(b) =>
							`<span class="tag-pill ${b.allowed ? "ok" : "err"}" title="${esc(b.note)}">${b.allowed ? "✓ 允许" : "✕ 拦截"} ${esc(b.bot)}</span>`,
					)
					.join("")}</div>`;

			panel.innerHTML = warnHtml + cards + botChips;
			if (!silent) H().toast("线上 GEO / SEO 基础设施检测完成", "ok");
		} catch (err) {
			panel.innerHTML = `<p class="hint" style="color:var(--danger)">检测失败：${H().esc(err.message)}</p>`;
			if (!silent) H().toast(err.message, "err");
		} finally {
			btn.disabled = false;
			btn.textContent = "重新检测线上状态";
		}
	}

	/* ------------------------------ 事件绑定 ------------------------------ */

	$("anMonthSelect").onchange = () => {
		loadReport($("anMonthSelect").value).catch((err) =>
			H().toast(err.message, "err"),
		);
	};

	$("anPrevMonth").onclick = () => {
		if (!report) return;
		const idx = report.months.findIndex(
			(m) => m.month === report.selectedMonth,
		);
		if (idx >= 0 && idx < report.months.length - 1) {
			loadReport(report.months[idx + 1].month).catch((err) =>
				H().toast(err.message, "err"),
			);
		}
	};

	$("anNextMonth").onclick = () => {
		if (!report) return;
		const idx = report.months.findIndex(
			(m) => m.month === report.selectedMonth,
		);
		if (idx > 0) {
			loadReport(report.months[idx - 1].month).catch((err) =>
				H().toast(err.message, "err"),
			);
		}
	};

	$("anDailyMetricSeg").addEventListener("click", (e) => {
		const btn = e.target.closest("[data-metric]");
		if (!btn) return;
		dailyMetric = btn.dataset.metric;
		for (const b of $("anDailyMetricSeg").querySelectorAll(".seg-btn")) {
			b.classList.toggle("on", b === btn);
		}
		renderDailyChart();
	});

	$("anMonthMetricSeg").addEventListener("click", (e) => {
		const btn = e.target.closest("[data-metric]");
		if (!btn) return;
		monthMetric = btn.dataset.metric;
		for (const b of $("anMonthMetricSeg").querySelectorAll(".seg-btn")) {
			b.classList.toggle("on", b === btn);
		}
		renderHistorySection();
	});

	// 代理点击：编辑文章 / 选择月份 / 单篇推 IndexNow
	$("tab-analytics").addEventListener("click", async (e) => {
		const editBtn = e.target.closest(".an-edit-post");
		if (editBtn) {
			e.preventDefault();
			H().openPostInEditor(editBtn.dataset.slug);
			return;
		}
		const monthBtn = e.target.closest(".an-pick-month");
		if (monthBtn) {
			loadReport(monthBtn.dataset.month).catch((err) =>
				H().toast(err.message, "err"),
			);
			window.scrollTo({ top: 0, behavior: "smooth" });
			return;
		}
		const pushBtn = e.target.closest(".an-push-url");
		if (pushBtn) {
			const url = pushBtn.dataset.url;
			pushBtn.disabled = true;
			pushBtn.textContent = "推送中…";
			try {
				const r = await H().post("/api/analytics/indexnow", { urls: [url] });
				H().toast(r.message, r.ok ? "ok" : "err");
			} catch (err) {
				H().toast(err.message, "err");
			} finally {
				pushBtn.disabled = false;
				pushBtn.textContent = "推收录";
			}
		}
	});

	$("anBtnSync").onclick = async () => {
		const btn = $("anBtnSync");
		btn.disabled = true;
		btn.textContent = "同步中…";
		try {
			const r = await H().post("/api/analytics/sync");
			report = r.report;
			renderAll();
			const warnNote = r.warnings?.length
				? `\n提示：${r.warnings.join("；")}`
				: "";
			H().toast(
				`同步完成：Zone ${r.syncedDays} 天、RUM ${r.rumDays} 天已合并归档${warnNote}`,
				"ok",
			);
		} catch (err) {
			H().toast(err.message, "err");
		} finally {
			btn.disabled = false;
			btn.textContent = "同步 Cloudflare 数据";
		}
	};

	$("anBtnInfraCheck").onclick = () => runInfraCheck(false);

	$("anBtnIndexNowAll").onclick = async () => {
		const btn = $("anBtnIndexNowAll");
		btn.disabled = true;
		btn.textContent = "推送中…";
		try {
			const r = await H().post("/api/analytics/indexnow", {});
			H().toast(r.message, r.ok ? "ok" : "err");
		} catch (err) {
			H().toast(err.message, "err");
		} finally {
			btn.disabled = false;
			btn.textContent = "IndexNow 推送全站 URL";
		}
	};

	async function downloadCsv(scope) {
		try {
			const r = await H().api(`/api/analytics/csv?scope=${scope}`);
			const blob = new Blob([r.csv], { type: "text/csv;charset=utf-8" });
			const url = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = url;
			a.download = r.filename;
			a.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
			H().toast(`已导出 ${r.filename}`, "ok");
		} catch (err) {
			H().toast(err.message, "err");
		}
	}
	$("anBtnCsvMonthly").onclick = () => downloadCsv("monthly");
	$("anBtnCsvDaily").onclick = () => downloadCsv("daily");

	/* ---------------------------- 数据源设置弹窗 ---------------------------- */

	function openConfigDlg() {
		const c = report?.config || {};
		$("an-cfg-token").value = "";
		$("an-cfg-token-hint").textContent = c.hasToken
			? `（当前已保存：${c.tokenHint}）`
			: "（未设置）";
		$("an-cfg-account").value = c.accountId || "";
		$("an-cfg-zone").value = c.zoneId || "";
		$("an-cfg-sitetag").value = c.siteTag || "";
		$("an-cfg-host").value = c.host || "";
		$("analyticsConfigDlg").showModal();
	}

	async function saveCfg(syncAfter) {
		const btn = syncAfter ? $("anBtnSaveSyncCfg") : $("anBtnSaveCfg");
		const origText = btn.textContent;
		btn.disabled = true;
		btn.textContent = syncAfter ? "保存并同步中…" : "保存中…";
		try {
			const r = await H().post("/api/analytics/config", {
				apiToken: $("an-cfg-token").value,
				accountId: $("an-cfg-account").value,
				zoneId: $("an-cfg-zone").value,
				siteTag: $("an-cfg-sitetag").value,
				host: $("an-cfg-host").value,
				syncAfter,
			});
			$("analyticsConfigDlg").close();
			report = r.synced ? r.synced.report : r.report;
			renderAll();
			if (r.synced) {
				H().toast(`配置已保存并同步 ${r.synced.syncedDays} 天历史数据`, "ok");
			} else {
				H().toast("数据源配置已保存（仅存本机）", "ok");
			}
		} catch (err) {
			H().toast(err.message, "err");
		} finally {
			btn.disabled = false;
			btn.textContent = origText;
		}
	}

	$("anBtnConfig").onclick = openConfigDlg;
	$("anBtnCancelCfg").onclick = () => $("analyticsConfigDlg").close();
	$("anBtnSaveCfg").onclick = () => saveCfg(false);
	$("anBtnSaveSyncCfg").onclick = () => saveCfg(true);

	/* ------------------------------ 暴露给主脚本 ------------------------------ */

	window.ADMIN_ANALYTICS = {
		onEnter: () => {
			if (!loadedOnce) {
				loadReport().catch((err) => H().toast(err.message, "err"));
			}
			if (!infraCheckedOnce) {
				runInfraCheck(true);
			}
		},
		refresh: () => {
			loadReport(report?.selectedMonth).catch((err) =>
				H().toast(err.message, "err"),
			);
		},
	};
})();
