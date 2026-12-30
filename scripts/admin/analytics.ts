// 本地内容后台 —— GEO / SEO 与访问量统计分析模块
//
// 数据源：
//   1. Cloudflare Zone 日级统计（httpRequests1dGroups）：最长保留 365 天，
//      含每日 PV、UV、请求数、缓存命中率、流量、威胁、国家分布、404 等状态码、
//      GoogleBot / BingBot 日级抓取量。
//   2. Cloudflare Web Analytics（rumPageloadEventsAdaptiveGroups）：近 90 天
//      真实浏览器访问（排除机器人），含每日 PV/Visits、热门着陆页、引流渠道
//      （自动区分 SEO 搜索引擎 / GEO AI 引擎 / 社媒外链 / 直接访问）、设备与地区。
//   3. Cloudflare 边缘日志（httpRequestsAdaptiveGroups）：近 29 天精确爬虫统计，
//      追踪 OAI-SearchBot、Claude-SearchBot、ExaSearchBot、GPTBot、Googlebot、
//      Bingbot 等 AI 与搜索爬虫对全站及 /llms.txt、/robots.txt、sitemap 的抓取，
//      并提取 404 死链 TOP 排行。
//   4. 本地持久化历史归档（.admin-data/analytics-history.json，已加入 .gitignore）：
//      每次同步自动按日/按月增量合并，避免 Cloudflare 滚动窗口过期导致历史数据丢失。
//   5. 站内文章实时 GEO / SEO 体检 + 线上基础设施自检 + IndexNow 一键推送。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import { analyticsConfig } from "../../src/config/analyticsConfig";
import { siteConfig } from "../../src/config/siteConfig";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const POSTS_DIR = path.join(ROOT, "src", "content", "posts");
const DYNAMIC_DIR = path.join(ROOT, "src", "content", "dynamic");
const DATA_DIR = path.join(ROOT, ".admin-data");
const CONFIG_FILE = path.join(DATA_DIR, "analytics-config.json");
const HISTORY_FILE = path.join(DATA_DIR, "analytics-history.json");

const CF_GRAPHQL = "https://api.cloudflare.com/client/v4/graphql";
const INDEXNOW_KEY = "b4c4b3f54a22496e9bd3bcddde02fe8c";
const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

/* ---------------------------------- 类型 ---------------------------------- */

export type AnalyticsLocalConfig = {
	apiToken: string;
	accountId: string;
	zoneId: string;
	siteTag: string;
	host: string;
};

export type AnalyticsConfigPublic = {
	hasToken: boolean;
	tokenHint: string;
	accountId: string;
	zoneId: string;
	siteTag: string;
	host: string;
	clarityUrl: string;
	siteUrl: string;
};

export type DailyZoneRecord = {
	date: string;
	pageViews: number;
	uniques: number;
	requests: number;
	cachedRequests: number;
	bytes: number;
	cachedBytes: number;
	threats: number;
	status2xx: number;
	status3xx: number;
	status403: number;
	status404: number;
	status5xx: number;
	googleBotPv: number;
	bingBotPv: number;
	countries: Record<string, { requests: number; bytes: number }>;
};

export type DailyRumRecord = {
	date: string;
	pageLoads: number;
	visits: number;
};

export type RumBreakdownItem = {
	key: string;
	count: number;
	visits: number;
};

export type RumRefererPathItem = {
	referer: string;
	path: string;
	count: number;
	visits: number;
};

export type RumBreakdownSnapshot = {
	since: string;
	until: string;
	paths: RumBreakdownItem[];
	referers: RumBreakdownItem[];
	refererPaths: RumRefererPathItem[];
	devices: RumBreakdownItem[];
	countries: RumBreakdownItem[];
	browsers: RumBreakdownItem[];
};

export type BotCategory = "geo_ai" | "seo_search" | "seo_tool" | "other_bot";

export type BotHitItem = {
	bot: string;
	category: BotCategory;
	count: number;
	sampleUa: string;
};

export type GeoFileHitItem = {
	path: string;
	total: number;
	aiHits: number;
	searchHits: number;
	topBots: Array<{ bot: string; count: number }>;
};

export type NotFoundPathItem = {
	path: string;
	count: number;
};

export type CrawlerSnapshot = {
	since: string;
	until: string;
	aiTotal: number;
	searchTotal: number;
	seoToolTotal: number;
	otherBotTotal: number;
	bots: BotHitItem[];
	geoFiles: GeoFileHitItem[];
	top404s: NotFoundPathItem[];
	dailyBots: Record<string, { ai: number; search: number; tool: number }>;
};

export type AnalyticsHistoryStore = {
	version: 1;
	updatedAt: string;
	host: string;
	daily: Record<string, DailyZoneRecord>;
	rumDaily: Record<string, DailyRumRecord>;
	rumBreakdowns: Record<string, RumBreakdownSnapshot>;
	crawlerSnapshots: Record<string, CrawlerSnapshot>;
};

export type ChannelCategory =
	| "seo_search"
	| "geo_ai"
	| "referral"
	| "direct"
	| "internal";

export type ChannelSummary = {
	category: ChannelCategory;
	label: string;
	count: number;
	visits: number;
	share: number;
};

export type MonthlySummary = {
	month: string;
	days: number;
	isCurrentMonth: boolean;
	pageViews: number;
	avgDailyPv: number;
	pvMomPct: number | null;
	avgDailyPvMomPct: number | null;
	uniques: number;
	avgDailyUv: number;
	uvMomPct: number | null;
	requests: number;
	cachedRequests: number;
	cacheHitRate: number;
	bytes: number;
	cachedBytes: number;
	threats: number;
	status404: number;
	status403: number;
	status5xx: number;
	googleBotPv: number;
	bingBotPv: number;
	rumPageLoads: number;
	rumVisits: number;
	postsPublished: number;
	dynamicsPublished: number;
};

export type MonthDetail = {
	month: string;
	summary: MonthlySummary;
	prevSummary: MonthlySummary | null;
	dailySeries: Array<{
		date: string;
		day: number;
		pageViews: number;
		uniques: number;
		requests: number;
		cachedRequests: number;
		bytes: number;
		status404: number;
		threats: number;
		googleBotPv: number;
		bingBotPv: number;
		rumPageLoads: number;
		rumVisits: number;
		botAi: number;
		botSearch: number;
	}>;
	countries: Array<{
		code: string;
		name: string;
		requests: number;
		bytes: number;
		share: number;
	}>;
	rumScope: string;
	rumScopeLabel: string;
	channels: ChannelSummary[];
	topPages: Array<{
		path: string;
		title: string;
		slug: string;
		count: number;
		visits: number;
		share: number;
	}>;
	topReferers: Array<{
		host: string;
		label: string;
		category: ChannelCategory;
		count: number;
		visits: number;
	}>;
	attribution: Array<{
		referer: string;
		refererLabel: string;
		category: ChannelCategory;
		path: string;
		title: string;
		count: number;
		visits: number;
	}>;
	devices: Array<{ key: string; label: string; count: number; share: number }>;
	rumCountries: Array<{
		code: string;
		name: string;
		count: number;
		visits: number;
		share: number;
	}>;
	crawlerScope: string;
	crawler: CrawlerSnapshot | null;
};

export type PostGeoSeoAudit = {
	slug: string;
	title: string;
	published: string;
	updated: string;
	draft: boolean;
	passwordProtected: boolean;
	words: number;
	slugLength: number;
	titleLength: number;
	descriptionLength: number;
	headingCount: number;
	imageCount: number;
	missingAltCount: number;
	hasCover: boolean;
	hasFaqOrSummary: boolean;
	hasStructuredBlocks: boolean;
	linkCount: number;
	seoScore: number;
	geoScore: number;
	issues: Array<{ level: "warn" | "tip"; text: string }>;
	rumPageLoads90d: number;
	rumVisits90d: number;
};

export type AnalyticsReport = {
	config: AnalyticsConfigPublic;
	updatedAt: string;
	hasData: boolean;
	today: string;
	selectedMonth: string;
	months: MonthlySummary[];
	monthDetail: MonthDetail | null;
	history: {
		firstDate: string;
		lastDate: string;
		totalDays: number;
		totalPageViews: number;
		totalUniques: number;
		totalRequests: number;
		avgCacheHitRate: number;
		totalBytes: number;
		totalCachedBytes: number;
		totalThreats: number;
		total404: number;
		totalRumPageLoads: number;
		totalRumVisits: number;
		peakDay: { date: string; pageViews: number } | null;
		peakMonth: { month: string; pageViews: number } | null;
		topCountries: Array<{
			code: string;
			name: string;
			requests: number;
			bytes: number;
			share: number;
		}>;
	};
	postAudits: PostGeoSeoAudit[];
	contentOverview: {
		totalPosts: number;
		publishedPosts: number;
		draftPosts: number;
		totalDynamics: number;
		avgSeoScore: number;
		avgGeoScore: number;
	};
};

export type InfraCheckResult = {
	checkedAt: string;
	siteUrl: string;
	robots: {
		ok: boolean;
		status: number;
		managedByCloudflare: boolean;
		hasSitemap: boolean;
		bots: Array<{
			bot: string;
			category: "geo_ai" | "seo_search";
			allowed: boolean;
			note: string;
		}>;
	};
	llmsTxt: {
		ok: boolean;
		status: number;
		bytes: number;
		postLinkCount: number;
	};
	llmsFullTxt: {
		ok: boolean;
		status: number;
		bytes: number;
	};
	sitemap: {
		ok: boolean;
		status: number;
		urlCount: number;
	};
	rss: {
		ok: boolean;
		status: number;
		itemCount: number;
	};
	indexNow: {
		ok: boolean;
		status: number;
		keyUrl: string;
	};
};

export type IndexNowPushResult = {
	status: number;
	ok: boolean;
	message: string;
	urls: string[];
	body: string;
};

/* ---------------------------------- 常量与映射 ---------------------------------- */

const COUNTRY_NAMES: Record<string, string> = {
	CN: "中国大陆",
	US: "美国",
	HK: "中国香港",
	TW: "中国台湾",
	JP: "日本",
	SG: "新加坡",
	DE: "德国",
	GB: "英国",
	NL: "荷兰",
	FR: "法国",
	KR: "韩国",
	CA: "加拿大",
	AU: "澳大利亚",
	BE: "比利时",
	FI: "芬兰",
	RU: "俄罗斯",
	UA: "乌克兰",
	IN: "印度",
	VN: "越南",
	ID: "印度尼西亚",
	MY: "马来西亚",
	TH: "泰国",
	PH: "菲律宾",
	BR: "巴西",
	PL: "波兰",
	CZ: "捷克",
	IE: "爱尔兰",
	SE: "瑞典",
	CH: "瑞士",
	ES: "西班牙",
	IT: "意大利",
	PT: "葡萄牙",
	AT: "奥地利",
	RO: "罗马尼亚",
	TR: "土耳其",
	MX: "墨西哥",
	AR: "阿根廷",
	CO: "哥伦比亚",
	CL: "智利",
	VE: "委内瑞拉",
	IL: "以色列",
	AE: "阿联酋",
	MO: "中国澳门",
	T1: "Tor 出口",
};

const DEVICE_LABELS: Record<string, string> = {
	desktop: "桌面端",
	mobile: "移动端",
	tablet: "平板端",
	other: "其他",
};

const CHANNEL_LABELS: Record<ChannelCategory, string> = {
	seo_search: "搜索引擎（SEO）",
	geo_ai: "AI 引擎（GEO）",
	referral: "社区与外链",
	direct: "直接访问",
	internal: "站内跳转",
};

const AI_REFERER_RULES: Array<[RegExp, string]> = [
	[/(^|\.)(chatgpt\.com|chat\.openai\.com|openai\.com)$/i, "ChatGPT"],
	[/(^|\.)perplexity\.ai$/i, "Perplexity"],
	[/(^|\.)claude\.ai$/i, "Claude"],
	[/(^|\.)(gemini\.google\.com|bard\.google\.com)$/i, "Gemini"],
	[/(^|\.)copilot\.microsoft\.com$/i, "Microsoft Copilot"],
	[/(^|\.)(kimi\.moonshot\.cn|kimi\.ai)$/i, "Kimi"],
	[/(^|\.)metaso\.cn$/i, "秘塔 AI"],
	[/(^|\.)deepseek\.com$/i, "DeepSeek"],
	[/(^|\.)doubao\.com$/i, "豆包"],
	[/(^|\.)yuanbao\.tencent\.com$/i, "腾讯元宝"],
	[/(^|\.)(grok\.com|x\.ai)$/i, "Grok"],
	[/(^|\.)you\.com$/i, "You.com"],
	[/(^|\.)phind\.com$/i, "Phind"],
	[/(^|\.)poe\.com$/i, "Poe"],
	[/(^|\.)felo\.ai$/i, "Felo AI"],
	[/(^|\.)genspark\.ai$/i, "Genspark"],
	[/(^|\.)exa\.ai$/i, "Exa AI"],
];

const SEARCH_REFERER_RULES: Array<[RegExp, string]> = [
	[/(^|\.)bing\.com$/i, "Bing"],
	[/(^|\.)google\.[a-z.]+$/i, "Google"],
	[/(^|\.)baidu\.com$/i, "百度"],
	[/(^|\.)duckduckgo\.com$/i, "DuckDuckGo"],
	[/(^|\.)yandex\.[a-z.]+$/i, "Yandex"],
	[/(^|\.)search\.brave\.com$/i, "Brave Search"],
	[/(^|\.)sogou\.com$/i, "搜狗"],
	[/(^|\.)so\.com$/i, "360 搜索"],
	[/(^|\.)sm\.cn$/i, "神马搜索"],
	[/(^|\.)search\.yahoo\.com$/i, "Yahoo"],
	[/(^|\.)ecosia\.org$/i, "Ecosia"],
	[/(^|\.)startpage\.com$/i, "Startpage"],
	[/(^|\.)kagi\.com$/i, "Kagi"],
];

const BOT_RULES: Array<[RegExp, string, BotCategory]> = [
	// AI / GEO 爬虫
	[/OAI-SearchBot/i, "OAI-SearchBot (ChatGPT 搜索)", "geo_ai"],
	[/ChatGPT-User/i, "ChatGPT-User (ChatGPT 实时)", "geo_ai"],
	[/GPTBot/i, "GPTBot (OpenAI)", "geo_ai"],
	[/Claude-SearchBot/i, "Claude-SearchBot (Claude 搜索)", "geo_ai"],
	[/Claude-User/i, "Claude-User (Claude 实时)", "geo_ai"],
	[/ClaudeBot|Claude-Web|anthropic-ai/i, "ClaudeBot (Anthropic)", "geo_ai"],
	[/PerplexityBot/i, "PerplexityBot (Perplexity)", "geo_ai"],
	[/Perplexity-User/i, "Perplexity-User (Perplexity 实时)", "geo_ai"],
	[
		/Google-Extended|Google-CloudVertexBot/i,
		"Google-Extended (Gemini)",
		"geo_ai",
	],
	[/ExaSearchBot/i, "ExaSearchBot (Exa AI)", "geo_ai"],
	[/KeenableBot/i, "KeenableBot (Keenable AI)", "geo_ai"],
	[/KimiBot/i, "KimiBot (Kimi)", "geo_ai"],
	[
		/Meta-ExternalAgent|Meta-ExternalFetcher|meta-webindexer/i,
		"Meta AI (Web Indexer)",
		"geo_ai",
	],
	[/Bytespider/i, "Bytespider (字节/豆包)", "geo_ai"],
	[/Applebot-Extended/i, "Applebot-Extended (Apple AI)", "geo_ai"],
	[/Amazonbot|Amzn-SearchBot/i, "Amazon AI / SearchBot", "geo_ai"],
	[/AzureAI-SearchBot/i, "AzureAI-SearchBot (微软 AI)", "geo_ai"],
	[/YouBot/i, "YouBot (You.com)", "geo_ai"],
	[/CCBot/i, "CCBot (CommonCrawl)", "geo_ai"],
	[/cohere-ai|MistralAI|AI2Bot|Diffbot|DeepSeek/i, "其他 AI 爬虫", "geo_ai"],
	// 传统搜索引擎爬虫
	[/Googlebot-Image/i, "Googlebot-Image", "seo_search"],
	[/Googlebot|GoogleOther|Google-InspectionTool/i, "Googlebot", "seo_search"],
	[/bingbot|BingPreview|adidxbot/i, "Bingbot", "seo_search"],
	[/Baiduspider/i, "Baiduspider (百度)", "seo_search"],
	[/YandexBot|Yandex/i, "YandexBot", "seo_search"],
	[/DuckDuckBot/i, "DuckDuckBot", "seo_search"],
	[/Bravebot/i, "Bravebot (Brave 搜索)", "seo_search"],
	[/Applebot/i, "Applebot", "seo_search"],
	[/YisouSpider/i, "YisouSpider (神马)", "seo_search"],
	[/Sogou/i, "Sogou (搜狗)", "seo_search"],
	[/360Spider/i, "360Spider", "seo_search"],
	[/PetalBot/i, "PetalBot (华为)", "seo_search"],
	[/SeznamBot|Naver|Yeti/i, "其他搜索引擎爬虫", "seo_search"],
	// SEO 工具爬虫
	[/AhrefsBot/i, "AhrefsBot", "seo_tool"],
	[/SemrushBot/i, "SemrushBot", "seo_tool"],
	[/MJ12bot/i, "MJ12bot", "seo_tool"],
	[/DotBot/i, "DotBot (Moz)", "seo_tool"],
	[/SERankingBacklinksBot/i, "SE Ranking Bot", "seo_tool"],
	[
		/DataForSeoBot|BLEXBot|SeobilityBot|Barkrowler|Rogerbot/i,
		"其他 SEO 工具",
		"seo_tool",
	],
];

function countryName(code: string): string {
	const c = (code || "").toUpperCase();
	return COUNTRY_NAMES[c] || c || "未知";
}

function classifyReferer(
	rawHost: string,
	siteHost: string,
): { category: ChannelCategory; label: string } {
	const h = (rawHost || "").trim().toLowerCase();
	if (!h) return { category: "direct", label: "直接访问" };
	if (h === siteHost.toLowerCase()) {
		return { category: "internal", label: "站内跳转" };
	}
	for (const [re, name] of AI_REFERER_RULES) {
		if (re.test(h)) return { category: "geo_ai", label: name };
	}
	for (const [re, name] of SEARCH_REFERER_RULES) {
		if (re.test(h)) return { category: "seo_search", label: name };
	}
	return { category: "referral", label: h };
}

export function classifyBot(ua: string): {
	bot: string;
	category: BotCategory;
} | null {
	const s = (ua || "").trim();
	if (!s) return null;
	for (const [re, name, category] of BOT_RULES) {
		if (re.test(s)) return { bot: name, category };
	}
	if (/bot|spider|crawler|slurp|fetcher|collector|externalhit/i.test(s)) {
		const tokenMatch = s.match(
			/([A-Za-z0-9_-]*(?:bot|spider|crawler|collector|externalhit)[A-Za-z0-9_-]*)/i,
		);
		return {
			bot: tokenMatch ? tokenMatch[1] : "其他爬虫",
			category: "other_bot",
		};
	}
	return null;
}

/* ---------------------------------- 时间工具 ---------------------------------- */

function todayStr(): string {
	const parts: Record<string, string> = {};
	for (const p of new Intl.DateTimeFormat("en-CA", {
		timeZone: siteConfig.timezone || "Asia/Shanghai",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(new Date())) {
		if (p.type !== "literal") parts[p.type] = p.value;
	}
	return `${parts.year}-${parts.month}-${parts.day}`;
}

function addDaysUtc(dateStr: string, delta: number): string {
	const d = new Date(`${dateStr}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + delta);
	return d.toISOString().slice(0, 10);
}

function daysInMonth(ym: string): number {
	const [y, m] = ym.split("-").map(Number);
	return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function monthRange(ym: string): { start: string; end: string } {
	const last = String(daysInMonth(ym)).padStart(2, "0");
	return { start: `${ym}-01`, end: `${ym}-${last}` };
}

function prevMonthStr(ym: string): string {
	const [y, m] = ym.split("-").map(Number);
	const d = new Date(Date.UTC(y, m - 2, 1));
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function maskToken(token: string): string {
	const t = token.trim();
	if (!t) return "";
	if (t.length <= 8) return `${t.slice(0, 2)}…${t.slice(-2)}`;
	return `${t.slice(0, 4)}…${t.slice(-4)}`;
}

/* ---------------------------------- 读写存储 ---------------------------------- */

function ensureDataDir(): void {
	fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
}

function defaultHost(): string {
	try {
		return new URL(siteConfig.site_url).host;
	} catch {
		return "blog.ipfox.cc";
	}
}

export function readAnalyticsConfig(): AnalyticsLocalConfig {
	let fileCfg: Partial<AnalyticsLocalConfig> = {};
	if (fs.existsSync(CONFIG_FILE)) {
		try {
			fileCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
		} catch {
			fileCfg = {};
		}
	}
	return {
		apiToken: String(
			fileCfg.apiToken ||
				process.env.CLOUDFLARE_API_TOKEN ||
				process.env.CF_API_TOKEN ||
				"",
		).trim(),
		accountId: String(
			fileCfg.accountId ||
				process.env.CLOUDFLARE_ACCOUNT_ID ||
				process.env.CF_ACCOUNT_ID ||
				"",
		).trim(),
		zoneId: String(
			fileCfg.zoneId ||
				process.env.CLOUDFLARE_ZONE_ID ||
				process.env.CF_ZONE_ID ||
				"",
		).trim(),
		siteTag: String(
			fileCfg.siteTag ||
				process.env.CLOUDFLARE_RUM_SITE_TAG ||
				process.env.CF_RUM_SITE_TAG ||
				"",
		).trim(),
		host: String(fileCfg.host || defaultHost()).trim(),
	};
}

export function toPublicConfig(
	cfg: AnalyticsLocalConfig,
): AnalyticsConfigPublic {
	const clarityId = analyticsConfig.microsoftClarityId || "";
	return {
		hasToken: cfg.apiToken.length > 0,
		tokenHint: maskToken(cfg.apiToken),
		accountId: cfg.accountId,
		zoneId: cfg.zoneId,
		siteTag: cfg.siteTag,
		host: cfg.host || defaultHost(),
		clarityUrl: clarityId
			? `https://clarity.microsoft.com/projects/view/${clarityId}`
			: "",
		siteUrl: siteConfig.site_url,
	};
}

export function saveAnalyticsConfig(input: {
	apiToken?: string;
	clearToken?: boolean;
	accountId?: string;
	zoneId?: string;
	siteTag?: string;
	host?: string;
}): AnalyticsConfigPublic {
	const prev = readAnalyticsConfig();
	const next: AnalyticsLocalConfig = {
		apiToken: input.clearToken
			? ""
			: input.apiToken?.trim()
				? input.apiToken.trim()
				: prev.apiToken,
		accountId:
			input.accountId !== undefined ? input.accountId.trim() : prev.accountId,
		zoneId: input.zoneId !== undefined ? input.zoneId.trim() : prev.zoneId,
		siteTag: input.siteTag !== undefined ? input.siteTag.trim() : prev.siteTag,
		host:
			input.host !== undefined ? input.host.trim() || defaultHost() : prev.host,
	};
	ensureDataDir();
	fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(next, null, "\t")}\n`, {
		encoding: "utf8",
		mode: 0o600,
	});
	return toPublicConfig(next);
}

export function readHistoryStore(): AnalyticsHistoryStore {
	if (fs.existsSync(HISTORY_FILE)) {
		try {
			const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
			return {
				version: 1,
				updatedAt: String(parsed.updatedAt || ""),
				host: String(parsed.host || defaultHost()),
				daily: parsed.daily || {},
				rumDaily: parsed.rumDaily || {},
				rumBreakdowns: parsed.rumBreakdowns || {},
				crawlerSnapshots: parsed.crawlerSnapshots || {},
			};
		} catch {
			// 损坏时退回空库，下次同步会重建
		}
	}
	return {
		version: 1,
		updatedAt: "",
		host: defaultHost(),
		daily: {},
		rumDaily: {},
		rumBreakdowns: {},
		crawlerSnapshots: {},
	};
}

export function writeHistoryStore(store: AnalyticsHistoryStore): void {
	ensureDataDir();
	fs.writeFileSync(
		HISTORY_FILE,
		`${JSON.stringify(store, null, "\t")}\n`,
		"utf8",
	);
}

/* ---------------------------- Cloudflare GraphQL ---------------------------- */

async function cfGraphql<T>(
	token: string,
	query: string,
	variables: Record<string, unknown>,
): Promise<T> {
	const res = await fetch(CF_GRAPHQL, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({ query, variables }),
	});
	const json = (await res.json().catch(() => null)) as {
		data?: T;
		errors?: Array<{ message?: string }>;
	} | null;
	if (!res.ok) {
		const msg =
			json?.errors
				?.map((e) => e.message)
				.filter(Boolean)
				.join("; ") || `HTTP ${res.status}`;
		throw new Error(`Cloudflare API 请求失败：${msg}`);
	}
	if (json?.errors && json.errors.length > 0) {
		const msg = json.errors
			.map((e) => e.message)
			.filter(Boolean)
			.join("; ");
		throw new Error(`Cloudflare GraphQL 错误：${msg}`);
	}
	if (!json?.data) {
		throw new Error("Cloudflare API 未返回数据");
	}
	return json.data;
}

type RawZoneDay = {
	dimensions: { date: string };
	sum: {
		requests: number;
		pageViews: number;
		bytes: number;
		cachedBytes: number;
		cachedRequests: number;
		threats: number;
		countryMap?: Array<{
			clientCountryName: string;
			requests: number;
			bytes: number;
		}>;
		browserMap?: Array<{ uaBrowserFamily: string; pageViews: number }>;
		responseStatusMap?: Array<{ edgeResponseStatus: number; requests: number }>;
	};
	uniq: { uniques: number };
};

export function normalizeZoneDay(row: RawZoneDay): DailyZoneRecord {
	const countries: Record<string, { requests: number; bytes: number }> = {};
	for (const c of row.sum.countryMap || []) {
		if (!c.clientCountryName) continue;
		countries[c.clientCountryName] = {
			requests: Number(c.requests || 0),
			bytes: Number(c.bytes || 0),
		};
	}
	let status2xx = 0;
	let status3xx = 0;
	let status403 = 0;
	let status404 = 0;
	let status5xx = 0;
	for (const st of row.sum.responseStatusMap || []) {
		const code = Number(st.edgeResponseStatus || 0);
		const n = Number(st.requests || 0);
		if (code >= 200 && code < 300) status2xx += n;
		else if (code >= 300 && code < 400) status3xx += n;
		else if (code === 403) status403 += n;
		else if (code === 404) status404 += n;
		else if (code >= 500) status5xx += n;
	}
	let googleBotPv = 0;
	let bingBotPv = 0;
	for (const b of row.sum.browserMap || []) {
		const f = (b.uaBrowserFamily || "").toLowerCase();
		if (f === "googlebot") googleBotPv += Number(b.pageViews || 0);
		else if (f === "bingbot") bingBotPv += Number(b.pageViews || 0);
	}
	return {
		date: row.dimensions.date,
		pageViews: Number(row.sum.pageViews || 0),
		uniques: Number(row.uniq?.uniques || 0),
		requests: Number(row.sum.requests || 0),
		cachedRequests: Number(row.sum.cachedRequests || 0),
		bytes: Number(row.sum.bytes || 0),
		cachedBytes: Number(row.sum.cachedBytes || 0),
		threats: Number(row.sum.threats || 0),
		status2xx,
		status3xx,
		status403,
		status404,
		status5xx,
		googleBotPv,
		bingBotPv,
		countries,
	};
}

type RawRumRow = {
	count: number;
	sum?: { visits?: number };
	dimensions: Record<string, string>;
};

function mapRumItems(
	rows: RawRumRow[] | undefined,
	dim: string,
): RumBreakdownItem[] {
	return (rows || []).map((r) => ({
		key: String(r.dimensions?.[dim] ?? ""),
		count: Number(r.count || 0),
		visits: Number(r.sum?.visits || 0),
	}));
}

async function fetchRumBreakdown(
	token: string,
	accountId: string,
	siteTag: string,
	host: string,
	sinceIso: string,
	untilIso: string,
): Promise<RumBreakdownSnapshot> {
	const query = `query($acc: String!, $siteTag: String!, $host: String!, $since: Time!, $until: Time!) {
		viewer {
			accounts(filter: { accountTag: $acc }) {
				paths: rumPageloadEventsAdaptiveGroups(
					filter: { siteTag: $siteTag, datetime_geq: $since, datetime_leq: $until, requestHost: $host }
					limit: 25
					orderBy: [count_DESC]
				) { count sum { visits } dimensions { requestPath } }
				referers: rumPageloadEventsAdaptiveGroups(
					filter: { siteTag: $siteTag, datetime_geq: $since, datetime_leq: $until, requestHost: $host }
					limit: 25
					orderBy: [count_DESC]
				) { count sum { visits } dimensions { refererHost } }
				refererPaths: rumPageloadEventsAdaptiveGroups(
					filter: { siteTag: $siteTag, datetime_geq: $since, datetime_leq: $until, requestHost: $host }
					limit: 40
					orderBy: [count_DESC]
				) { count sum { visits } dimensions { refererHost requestPath } }
				devices: rumPageloadEventsAdaptiveGroups(
					filter: { siteTag: $siteTag, datetime_geq: $since, datetime_leq: $until, requestHost: $host }
					limit: 10
					orderBy: [count_DESC]
				) { count sum { visits } dimensions { deviceType } }
				countries: rumPageloadEventsAdaptiveGroups(
					filter: { siteTag: $siteTag, datetime_geq: $since, datetime_leq: $until, requestHost: $host }
					limit: 20
					orderBy: [count_DESC]
				) { count sum { visits } dimensions { countryName } }
				browsers: rumPageloadEventsAdaptiveGroups(
					filter: { siteTag: $siteTag, datetime_geq: $since, datetime_leq: $until, requestHost: $host }
					limit: 15
					orderBy: [count_DESC]
				) { count sum { visits } dimensions { userAgentBrowser } }
			}
		}
	}`;
	const data = await cfGraphql<{
		viewer: {
			accounts: Array<{
				paths?: RawRumRow[];
				referers?: RawRumRow[];
				refererPaths?: RawRumRow[];
				devices?: RawRumRow[];
				countries?: RawRumRow[];
				browsers?: RawRumRow[];
			}>;
		};
	}>(token, query, {
		acc: accountId,
		siteTag,
		host,
		since: sinceIso,
		until: untilIso,
	});
	const acc = data.viewer.accounts[0] || {};
	return {
		since: sinceIso.slice(0, 10),
		until: untilIso.slice(0, 10),
		paths: mapRumItems(acc.paths, "requestPath"),
		referers: mapRumItems(acc.referers, "refererHost"),
		refererPaths: (acc.refererPaths || []).map((r) => ({
			referer: String(r.dimensions?.refererHost ?? ""),
			path: String(r.dimensions?.requestPath ?? ""),
			count: Number(r.count || 0),
			visits: Number(r.sum?.visits || 0),
		})),
		devices: mapRumItems(acc.devices, "deviceType"),
		countries: mapRumItems(acc.countries, "countryName"),
		browsers: mapRumItems(acc.browsers, "userAgentBrowser"),
	};
}

export function buildCrawlerSnapshot(
	since: string,
	until: string,
	rawBots: Array<{ count: number; ua: string }>,
	rawGeoFiles: Array<{ count: number; path: string; ua: string }>,
	raw404s: Array<{ count: number; path: string }>,
	rawDailyBots: Array<{ count: number; date: string; ua: string }>,
): CrawlerSnapshot {
	const botMap = new Map<string, BotHitItem>();
	for (const row of rawBots) {
		const info = classifyBot(row.ua);
		if (!info) continue;
		const existing = botMap.get(info.bot);
		if (existing) {
			existing.count += row.count;
		} else {
			botMap.set(info.bot, {
				bot: info.bot,
				category: info.category,
				count: row.count,
				sampleUa: row.ua,
			});
		}
	}
	const bots = [...botMap.values()].sort((a, b) => b.count - a.count);
	let aiTotal = 0;
	let searchTotal = 0;
	let seoToolTotal = 0;
	let otherBotTotal = 0;
	for (const b of bots) {
		if (b.category === "geo_ai") aiTotal += b.count;
		else if (b.category === "seo_search") searchTotal += b.count;
		else if (b.category === "seo_tool") seoToolTotal += b.count;
		else otherBotTotal += b.count;
	}

	const fileMap = new Map<
		string,
		{
			total: number;
			aiHits: number;
			searchHits: number;
			botCounts: Map<string, number>;
		}
	>();
	for (const row of rawGeoFiles) {
		let entry = fileMap.get(row.path);
		if (!entry) {
			entry = { total: 0, aiHits: 0, searchHits: 0, botCounts: new Map() };
			fileMap.set(row.path, entry);
		}
		entry.total += row.count;
		const info = classifyBot(row.ua);
		const label = info ? info.bot : "普通客户端 / RSS 阅读器";
		entry.botCounts.set(label, (entry.botCounts.get(label) || 0) + row.count);
		if (info?.category === "geo_ai") entry.aiHits += row.count;
		else if (info?.category === "seo_search") entry.searchHits += row.count;
	}
	const geoFiles: GeoFileHitItem[] = [
		"/llms.txt",
		"/llms-full.txt",
		"/robots.txt",
		"/sitemap-index.xml",
		"/sitemap-0.xml",
		"/rss.xml",
	].map((p) => {
		const entry = fileMap.get(p);
		if (!entry) {
			return { path: p, total: 0, aiHits: 0, searchHits: 0, topBots: [] };
		}
		const topBots = [...entry.botCounts.entries()]
			.sort((a, b) => b[1] - a[1])
			.slice(0, 6)
			.map(([bot, count]) => ({ bot, count }));
		return {
			path: p,
			total: entry.total,
			aiHits: entry.aiHits,
			searchHits: entry.searchHits,
			topBots,
		};
	});

	const dailyBots: Record<
		string,
		{ ai: number; search: number; tool: number }
	> = {};
	for (const row of rawDailyBots) {
		const info = classifyBot(row.ua);
		if (!info) continue;
		const d = row.date;
		if (!dailyBots[d]) dailyBots[d] = { ai: 0, search: 0, tool: 0 };
		if (info.category === "geo_ai") dailyBots[d].ai += row.count;
		else if (info.category === "seo_search") dailyBots[d].search += row.count;
		else if (info.category === "seo_tool") dailyBots[d].tool += row.count;
	}

	const top404s = raw404s
		.filter((r) => r.path)
		.sort((a, b) => b.count - a.count)
		.slice(0, 15);

	return {
		since,
		until,
		aiTotal,
		searchTotal,
		seoToolTotal,
		otherBotTotal,
		bots,
		geoFiles,
		top404s,
		dailyBots,
	};
}

async function fetchCrawlerSnapshot(
	token: string,
	zoneId: string,
	sinceIso: string,
	untilIso: string,
): Promise<CrawlerSnapshot> {
	const query = `query($zone: String!, $since: Time!, $until: Time!) {
		viewer {
			zones(filter: { zoneTag: $zone }) {
				bots: httpRequestsAdaptiveGroups(
					filter: {
						datetime_geq: $since
						datetime_leq: $until
						OR: [
							{ userAgent_like: "%bot%" }
							{ userAgent_like: "%Bot%" }
							{ userAgent_like: "%Spider%" }
							{ userAgent_like: "%spider%" }
							{ userAgent_like: "%crawler%" }
							{ userAgent_like: "%ChatGPT%" }
							{ userAgent_like: "%Claude%" }
							{ userAgent_like: "%Perplexity%" }
							{ userAgent_like: "%Google-Extended%" }
							{ userAgent_like: "%anthropic%" }
						]
					}
					limit: 120
					orderBy: [count_DESC]
				) {
					count
					dimensions { userAgent }
				}
				geoFiles: httpRequestsAdaptiveGroups(
					filter: {
						datetime_geq: $since
						datetime_leq: $until
						clientRequestPath_in: ["/llms.txt", "/llms-full.txt", "/robots.txt", "/sitemap-index.xml", "/sitemap-0.xml", "/rss.xml"]
					}
					limit: 120
					orderBy: [count_DESC]
				) {
					count
					dimensions { clientRequestPath userAgent }
				}
				notFounds: httpRequestsAdaptiveGroups(
					filter: {
						datetime_geq: $since
						datetime_leq: $until
						edgeResponseStatus: 404
					}
					limit: 20
					orderBy: [count_DESC]
				) {
					count
					dimensions { clientRequestPath }
				}
				dailyBots: httpRequestsAdaptiveGroups(
					filter: {
						datetime_geq: $since
						datetime_leq: $until
						OR: [
							{ userAgent_like: "%bot%" }
							{ userAgent_like: "%Bot%" }
							{ userAgent_like: "%Spider%" }
						]
					}
					limit: 500
					orderBy: [date_ASC]
				) {
					count
					dimensions { date userAgent }
				}
			}
		}
	}`;
	const data = await cfGraphql<{
		viewer: {
			zones: Array<{
				bots?: Array<{ count: number; dimensions: { userAgent: string } }>;
				geoFiles?: Array<{
					count: number;
					dimensions: { clientRequestPath: string; userAgent: string };
				}>;
				notFounds?: Array<{
					count: number;
					dimensions: { clientRequestPath: string };
				}>;
				dailyBots?: Array<{
					count: number;
					dimensions: { date: string; userAgent: string };
				}>;
			}>;
		};
	}>(token, query, { zone: zoneId, since: sinceIso, until: untilIso });
	const z = data.viewer.zones[0] || {};
	return buildCrawlerSnapshot(
		sinceIso.slice(0, 10),
		untilIso.slice(0, 10),
		(z.bots || []).map((r) => ({
			count: Number(r.count || 0),
			ua: String(r.dimensions?.userAgent || ""),
		})),
		(z.geoFiles || []).map((r) => ({
			count: Number(r.count || 0),
			path: String(r.dimensions?.clientRequestPath || ""),
			ua: String(r.dimensions?.userAgent || ""),
		})),
		(z.notFounds || []).map((r) => ({
			count: Number(r.count || 0),
			path: String(r.dimensions?.clientRequestPath || ""),
		})),
		(z.dailyBots || []).map((r) => ({
			count: Number(r.count || 0),
			date: String(r.dimensions?.date || ""),
			ua: String(r.dimensions?.userAgent || ""),
		})),
	);
}

export async function syncCloudflareAnalytics(): Promise<{
	syncedDays: number;
	rumDays: number;
	warnings: string[];
	report: AnalyticsReport;
}> {
	const cfg = readAnalyticsConfig();
	if (!cfg.apiToken) {
		throw new Error(
			"尚未配置 Cloudflare API Token。请点右上角「数据源设置」填入只读 Token（需 Account Analytics: Read 与 Zone Analytics: Read 权限）。",
		);
	}
	if (!cfg.zoneId) {
		throw new Error("尚未配置 Zone ID，请先在「数据源设置」中填写。");
	}

	const store = readHistoryStore();
	store.host = cfg.host || defaultHost();
	const warnings: string[] = [];
	const today = todayStr();
	const untilDate = addDaysUtc(today, 1);
	const sinceYear = addDaysUtc(today, -364);

	// 1. Zone 日级数据（最多 365 天）
	const zoneQuery = `query($zone: String!, $since: Date!, $until: Date!) {
		viewer {
			zones(filter: { zoneTag: $zone }) {
				httpRequests1dGroups(
					filter: { date_geq: $since, date_leq: $until }
					limit: 400
					orderBy: [date_ASC]
				) {
					dimensions { date }
					sum {
						requests
						pageViews
						bytes
						cachedBytes
						cachedRequests
						threats
						countryMap { clientCountryName requests bytes }
						browserMap { uaBrowserFamily pageViews }
						responseStatusMap { edgeResponseStatus requests }
					}
					uniq { uniques }
				}
			}
		}
	}`;
	const zoneData = await cfGraphql<{
		viewer: { zones: Array<{ httpRequests1dGroups?: RawZoneDay[] }> };
	}>(cfg.apiToken, zoneQuery, {
		zone: cfg.zoneId,
		since: sinceYear,
		until: untilDate,
	});
	const zoneRows = zoneData.viewer.zones[0]?.httpRequests1dGroups || [];
	for (const row of zoneRows) {
		const norm = normalizeZoneDay(row);
		store.daily[norm.date] = norm;
	}

	// 2. Web Analytics (RUM)：近 90 天每日 + 按月 & 滚动细分
	let rumDays = 0;
	if (cfg.accountId && cfg.siteTag) {
		const nowIso = new Date().toISOString();
		const rumMinDate = addDaysUtc(today, -89);
		const rumMinIso = `${rumMinDate}T00:00:00Z`;
		try {
			const rumDailyQuery = `query($acc: String!, $siteTag: String!, $host: String!, $since: Time!, $until: Time!) {
				viewer {
					accounts(filter: { accountTag: $acc }) {
						rumPageloadEventsAdaptiveGroups(
							filter: { siteTag: $siteTag, datetime_geq: $since, datetime_leq: $until, requestHost: $host }
							limit: 1000
							orderBy: [date_ASC]
						) {
							count
							sum { visits }
							dimensions { date }
						}
					}
				}
			}`;
			const rumDailyRes = await cfGraphql<{
				viewer: {
					accounts: Array<{ rumPageloadEventsAdaptiveGroups?: RawRumRow[] }>;
				};
			}>(cfg.apiToken, rumDailyQuery, {
				acc: cfg.accountId,
				siteTag: cfg.siteTag,
				host: store.host,
				since: rumMinIso,
				until: nowIso,
			});
			const rows =
				rumDailyRes.viewer.accounts[0]?.rumPageloadEventsAdaptiveGroups || [];
			rumDays = rows.length;
			for (const r of rows) {
				const d = String(r.dimensions?.date || "");
				if (!d) continue;
				store.rumDaily[d] = {
					date: d,
					pageLoads: Number(r.count || 0),
					visits: Number(r.sum?.visits || 0),
				};
			}

			// 滚动 90 天 + 近 30 天 + 当前月 & 前两个月（自动裁剪至 90 天内）
			store.rumBreakdowns.last90d = await fetchRumBreakdown(
				cfg.apiToken,
				cfg.accountId,
				cfg.siteTag,
				store.host,
				rumMinIso,
				nowIso,
			);
			const since30Iso = `${addDaysUtc(today, -29)}T00:00:00Z`;
			store.rumBreakdowns.last30d = await fetchRumBreakdown(
				cfg.apiToken,
				cfg.accountId,
				cfg.siteTag,
				store.host,
				since30Iso,
				nowIso,
			);

			const curYm = today.slice(0, 7);
			const recentMonths = [
				curYm,
				prevMonthStr(curYm),
				prevMonthStr(prevMonthStr(curYm)),
			];
			for (const ym of recentMonths) {
				const { start, end } = monthRange(ym);
				const clampedStart = start < rumMinDate ? rumMinDate : start;
				const clampedEnd = end > today ? today : end;
				if (clampedStart > clampedEnd) continue;
				const endIso =
					clampedEnd === today ? nowIso : `${clampedEnd}T23:59:59Z`;
				store.rumBreakdowns[ym] = await fetchRumBreakdown(
					cfg.apiToken,
					cfg.accountId,
					cfg.siteTag,
					store.host,
					`${clampedStart}T00:00:00Z`,
					endIso,
				);
			}
		} catch (err) {
			warnings.push(
				`Web Analytics（RUM）同步跳过：${err instanceof Error ? err.message : String(err)}`,
			);
		}
	} else {
		warnings.push(
			"未填写 Account ID 或 RUM Site Tag，已跳过 Web Analytics 真实访问与渠道归因。",
		);
	}

	// 3. 边缘自适应爬虫与 GEO 索引文件监控（Free 套餐上限 4w2d，安全取近 28 天 + 本月）
	try {
		const nowIso = new Date().toISOString();
		const crawlMinDate = addDaysUtc(today, -28);
		store.crawlerSnapshots.last28d = await fetchCrawlerSnapshot(
			cfg.apiToken,
			cfg.zoneId,
			`${crawlMinDate}T00:00:00Z`,
			nowIso,
		);
		const curYm = today.slice(0, 7);
		const curStart = `${curYm}-01`;
		const clampedCurStart = curStart < crawlMinDate ? crawlMinDate : curStart;
		store.crawlerSnapshots[curYm] = await fetchCrawlerSnapshot(
			cfg.apiToken,
			cfg.zoneId,
			`${clampedCurStart}T00:00:00Z`,
			nowIso,
		);
	} catch (err) {
		warnings.push(
			`爬虫日志同步跳过：${err instanceof Error ? err.message : String(err)}`,
		);
	}

	store.updatedAt = new Date().toISOString();
	writeHistoryStore(store);

	return {
		syncedDays: zoneRows.length,
		rumDays,
		warnings,
		report: buildAnalyticsReport(today.slice(0, 7)),
	};
}

/* ----------------------------- 文章 GEO/SEO 体检 ----------------------------- */

type LocalPostInfo = {
	slug: string;
	title: string;
	published: string;
	updated: string;
	draft: boolean;
	passwordProtected: boolean;
	description: string;
	image: string;
	category: string;
	tags: string[];
	body: string;
};

function scanLocalPosts(): LocalPostInfo[] {
	if (!fs.existsSync(POSTS_DIR)) return [];
	const out: LocalPostInfo[] = [];
	for (const entry of fs.readdirSync(POSTS_DIR, { withFileTypes: true })) {
		if (!entry.isFile() || !/\.(md|mdx)$/i.test(entry.name)) continue;
		const slug = entry.name.replace(/\.(md|mdx)$/i, "");
		const raw = fs.readFileSync(path.join(POSTS_DIR, entry.name), "utf8");
		const parsed = matter(raw);
		const d = parsed.data as Record<string, unknown>;
		const fmtDate = (v: unknown): string => {
			if (!v) return "";
			if (v instanceof Date) return v.toISOString().slice(0, 10);
			return String(v).slice(0, 10);
		};
		out.push({
			slug,
			title: String(d.title || slug),
			published: fmtDate(d.published),
			updated: fmtDate(d.updated),
			draft: Boolean(d.draft),
			passwordProtected: Boolean(d.password),
			description: String(d.description || "").trim(),
			image: String(d.image || "").trim(),
			category: String(d.category || "").trim(),
			tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
			body: parsed.content || "",
		});
	}
	return out.sort((a, b) => (a.published < b.published ? 1 : -1));
}

function scanDynamicMonths(): Map<string, number> {
	const counts = new Map<string, number>();
	if (!fs.existsSync(DYNAMIC_DIR)) return counts;
	for (const entry of fs.readdirSync(DYNAMIC_DIR, { withFileTypes: true })) {
		if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
		const m = entry.name.match(/^(\d{4}-\d{2})-/);
		if (m) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
	}
	return counts;
}

function countWords(text: string): number {
	const plain = text
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[#>*`~_-]+/g, " ");
	const cjk = (plain.match(/[\u4e00-\u9fff]/g) || []).length;
	const latin = (plain.match(/[A-Za-z0-9_]+/g) || []).length;
	return cjk + latin;
}

function auditPosts(
	posts: LocalPostInfo[],
	rumPaths90d: RumBreakdownItem[],
): PostGeoSeoAudit[] {
	const rumMap = new Map<string, { count: number; visits: number }>();
	for (const item of rumPaths90d) {
		const norm = item.key.replace(/\/+$/, "");
		const cur = rumMap.get(norm) || { count: 0, visits: 0 };
		cur.count += item.count;
		cur.visits += item.visits;
		rumMap.set(norm, cur);
	}

	const nowMs = Date.now();
	return posts.map((p) => {
		const body = p.body;
		const words = countWords(body);
		const headings = [...body.matchAll(/^#{2,3}\s+(.+)$/gm)].map((m) => m[1]);
		const images = [...body.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];
		const missingAltCount = images.filter((m) => !m[1].trim()).length;
		const links = [...body.matchAll(/(?<!!)\[([^\]]+)\]\(([^)]+)\)/g)];
		const hasCode = /```[\s\S]*?```/.test(body);
		const hasList = /^\s*(?:[-*+]|\d+\.)\s+/m.test(body);
		const hasTable = /^\|.+\|\s*\n\|[-:| ]+\|/m.test(body);
		const hasCallout = /^>\s+/m.test(body);
		const hasStructuredBlocks =
			[hasCode, hasList, hasTable, hasCallout].filter(Boolean).length >= 2;
		const hasFaqOrSummary =
			headings.some((h) =>
				/(常见问题|FAQ|Q&A|总结|结论|小结|对比|注意事项|？|\?)/i.test(h),
			) || /(?:^|\n)##+\s*(?:FAQ|常见问题|总结)/i.test(body);

		const issues: Array<{ level: "warn" | "tip"; text: string }> = [];
		let seoScore = 0;
		let geoScore = 0;

		// SEO 评分（100）
		const titleLen = [...p.title].length;
		if (titleLen >= 8 && titleLen <= 45) {
			seoScore += 20;
		} else if (titleLen > 45) {
			seoScore += 12;
			issues.push({
				level: "tip",
				text: `标题偏长（${titleLen} 字），搜索结果可能被截断，建议 15–42 字`,
			});
		} else {
			seoScore += 8;
			issues.push({ level: "warn", text: "标题过短，建议补充核心关键词" });
		}

		const descLen = [...p.description].length;
		if (descLen >= 45 && descLen <= 165) {
			seoScore += 25;
			geoScore += 20;
		} else if (descLen > 0) {
			seoScore += 14;
			geoScore += 12;
			issues.push({
				level: "tip",
				text:
					descLen < 45
						? `摘要偏短（${descLen} 字），同时用于 SEO 描述与 /llms.txt，建议 50–150 字`
						: `摘要偏长（${descLen} 字），建议精简到 150 字以内`,
			});
		} else {
			issues.push({
				level: "warn",
				text: "缺少文章摘要（description），会直接影响搜索点击率与 /llms.txt 索引质量",
			});
		}

		const slugLen = p.slug.length;
		if (slugLen <= 70) {
			seoScore += 15;
		} else if (slugLen <= 100) {
			seoScore += 9;
			issues.push({
				level: "tip",
				text: `URL slug 偏长（${slugLen} 字符），新文章建议控制在 60 字符内`,
			});
		} else {
			seoScore += 4;
			issues.push({
				level: "warn",
				text: `URL slug 过长（${slugLen} 字符），不利于分享与搜索展示（已上线文章不建议随意改链接）`,
			});
		}

		if (headings.length >= 3) {
			seoScore += 15;
			geoScore += 20;
		} else if (headings.length >= 1) {
			seoScore += 9;
			geoScore += 10;
			issues.push({
				level: "tip",
				text: `小标题偏少（仅 ${headings.length} 个 H2/H3），增加清晰分节更便于 AI 切块引用`,
			});
		} else {
			issues.push({
				level: "warn",
				text: "正文缺少 H2/H3 小标题，搜索与 AI 难以提取结构化答案",
			});
		}

		const hasCover = Boolean(p.image);
		const altRatio =
			images.length === 0
				? 1
				: (images.length - missingAltCount) / images.length;
		if (hasCover && altRatio >= 0.8) {
			seoScore += 15;
		} else {
			if (!hasCover) {
				issues.push({
					level: "tip",
					text: "未设置封面图（image），分享卡片与列表点击率会偏弱",
				});
			}
			if (missingAltCount > 0) {
				issues.push({
					level: "warn",
					text: `${missingAltCount}/${images.length} 张配图缺少 alt 替代文字，影响图片搜索与语义理解`,
				});
			}
			seoScore += (hasCover ? 7 : 0) + Math.round(altRatio * 8);
		}

		if (p.category && p.tags.length >= 2) {
			seoScore += 10;
		} else {
			seoScore += (p.category ? 5 : 0) + Math.min(5, p.tags.length * 2);
			if (!p.category || p.tags.length < 2) {
				issues.push({
					level: "tip",
					text: "建议补全分类并至少配置 2 个核心主题标签",
				});
			}
		}

		// GEO 专项评分剩余 60 分
		if (words >= 1200) {
			geoScore += 20;
		} else if (words >= 600) {
			geoScore += 15;
		} else if (words >= 300) {
			geoScore += 9;
			issues.push({
				level: "tip",
				text: `正文约 ${words} 字，深度较浅；GEO 优先引用 800 字以上的完整实操内容`,
			});
		} else {
			geoScore += 4;
			issues.push({
				level: "warn",
				text: `正文仅 ${words} 字，信息密度不足，很难获得搜索排名或 AI 引用`,
			});
		}

		if (hasStructuredBlocks) {
			geoScore += 20;
		} else {
			geoScore += 10;
			issues.push({
				level: "tip",
				text: "可适当增加步骤列表、对比表格或引用块，提升 AI 抽取准确率",
			});
		}

		if (hasFaqOrSummary) {
			geoScore += 10;
		} else {
			issues.push({
				level: "tip",
				text: "建议在文末补充「常见问题（FAQ）」或「核心结论」，大幅提升 ChatGPT / Perplexity 引用率",
			});
		}

		const refDate = p.updated || p.published;
		const ageDays = refDate
			? Math.floor(
					(nowMs - new Date(`${refDate}T00:00:00Z`).getTime()) / 86400000,
				)
			: 999;
		if (ageDays <= 180 && links.length >= 1) {
			geoScore += 10;
		} else {
			geoScore += (ageDays <= 180 ? 5 : 2) + (links.length >= 1 ? 5 : 0);
			if (ageDays > 180) {
				issues.push({
					level: "tip",
					text: `内容已超过 ${ageDays} 天未更新，定期修订并填写 updated 日期有助于保持时效权重`,
				});
			}
			if (links.length === 0) {
				issues.push({
					level: "tip",
					text: "正文缺少站内/权威外链，补充官方文档或相关文章链接可增强可信度",
				});
			}
		}

		if (p.draft) {
			issues.unshift({
				level: "warn",
				text: "草稿状态：不会生成页面，也不会进入 sitemap 和 /llms.txt",
			});
		}
		if (p.passwordProtected) {
			issues.unshift({
				level: "tip",
				text: "文章已加密：搜索引擎和 AI 无法读取正文内容",
			});
		}

		const rumHit = rumMap.get(`/posts/${p.slug}`) || { count: 0, visits: 0 };
		return {
			slug: p.slug,
			title: p.title,
			published: p.published,
			updated: p.updated,
			draft: p.draft,
			passwordProtected: p.passwordProtected,
			words,
			slugLength: slugLen,
			titleLength: titleLen,
			descriptionLength: descLen,
			headingCount: headings.length,
			imageCount: images.length,
			missingAltCount,
			hasCover,
			hasFaqOrSummary,
			hasStructuredBlocks,
			linkCount: links.length,
			seoScore: Math.min(100, seoScore),
			geoScore: Math.min(100, geoScore),
			issues,
			rumPageLoads90d: rumHit.count,
			rumVisits90d: rumHit.visits,
		};
	});
}

/* ------------------------------ 报告聚合计算 ------------------------------ */

function pctChange(curr: number, prev: number): number | null {
	if (prev <= 0) return null;
	return Number((((curr - prev) / prev) * 100).toFixed(1));
}

function buildTitleMap(posts: LocalPostInfo[]): Map<string, string> {
	const map = new Map<string, string>([
		["/", "首页"],
		["/archive", "归档"],
		["/categories", "分类"],
		["/tags", "标签"],
		["/friends", "友链"],
		["/about", "关于"],
		["/gallery", "相册"],
		["/dynamic", "动态"],
		["/rss", "RSS 订阅页"],
		["/search", "搜索页"],
	]);
	for (const p of posts) {
		map.set(`/posts/${p.slug}`, p.title);
	}
	return map;
}

function resolvePathTitle(
	rawPath: string,
	titleMap: Map<string, string>,
): { title: string; slug: string } {
	const clean = rawPath === "/" ? "/" : rawPath.replace(/\/+$/, "");
	const matched = titleMap.get(clean);
	const postMatch = clean.match(/^\/posts\/([^/]+)$/);
	return {
		title: matched || rawPath,
		slug: postMatch ? postMatch[1] : "",
	};
}

export function buildAnalyticsReport(requestedMonth?: string): AnalyticsReport {
	const cfg = readAnalyticsConfig();
	const store = readHistoryStore();
	const today = todayStr();
	const curMonth = today.slice(0, 7);

	const posts = scanLocalPosts();
	const titleMap = buildTitleMap(posts);
	const dynMonths = scanDynamicMonths();
	const postMonths = new Map<string, number>();
	for (const p of posts) {
		if (!p.draft && p.published.length >= 7) {
			const ym = p.published.slice(0, 7);
			postMonths.set(ym, (postMonths.get(ym) || 0) + 1);
		}
	}

	const allDates = Object.keys(store.daily).sort();
	const monthBuckets = new Map<string, DailyZoneRecord[]>();
	for (const d of allDates) {
		const ym = d.slice(0, 7);
		const arr = monthBuckets.get(ym) || [];
		arr.push(store.daily[d]);
		monthBuckets.set(ym, arr);
	}

	const rumByMonth = new Map<string, { pageLoads: number; visits: number }>();
	for (const [d, r] of Object.entries(store.rumDaily)) {
		const ym = d.slice(0, 7);
		const cur = rumByMonth.get(ym) || { pageLoads: 0, visits: 0 };
		cur.pageLoads += r.pageLoads;
		cur.visits += r.visits;
		rumByMonth.set(ym, cur);
	}

	const monthKeys = [...monthBuckets.keys()].sort();
	const monthsAsc: MonthlySummary[] = [];

	for (let i = 0; i < monthKeys.length; i++) {
		const ym = monthKeys[i];
		const rows = monthBuckets.get(ym) || [];
		const days = rows.length;
		let pageViews = 0;
		let uniques = 0;
		let requests = 0;
		let cachedRequests = 0;
		let bytes = 0;
		let cachedBytes = 0;
		let threats = 0;
		let status404 = 0;
		let status403 = 0;
		let status5xx = 0;
		let googleBotPv = 0;
		let bingBotPv = 0;
		for (const r of rows) {
			pageViews += r.pageViews;
			uniques += r.uniques;
			requests += r.requests;
			cachedRequests += r.cachedRequests;
			bytes += r.bytes;
			cachedBytes += r.cachedBytes;
			threats += r.threats;
			status404 += r.status404;
			status403 += r.status403;
			status5xx += r.status5xx;
			googleBotPv += r.googleBotPv;
			bingBotPv += r.bingBotPv;
		}
		const avgDailyPv = days > 0 ? Number((pageViews / days).toFixed(1)) : 0;
		const avgDailyUv = days > 0 ? Number((uniques / days).toFixed(1)) : 0;
		const cacheHitRate =
			requests > 0 ? Number(((cachedRequests / requests) * 100).toFixed(1)) : 0;
		const rum = rumByMonth.get(ym) || { pageLoads: 0, visits: 0 };
		const prev = i > 0 ? monthsAsc[i - 1] : null;

		monthsAsc.push({
			month: ym,
			days,
			isCurrentMonth: ym === curMonth,
			pageViews,
			avgDailyPv,
			pvMomPct: prev ? pctChange(pageViews, prev.pageViews) : null,
			avgDailyPvMomPct: prev ? pctChange(avgDailyPv, prev.avgDailyPv) : null,
			uniques,
			avgDailyUv,
			uvMomPct: prev ? pctChange(avgDailyUv, prev.avgDailyUv) : null,
			requests,
			cachedRequests,
			cacheHitRate,
			bytes,
			cachedBytes,
			threats,
			status404,
			status403,
			status5xx,
			googleBotPv,
			bingBotPv,
			rumPageLoads: rum.pageLoads,
			rumVisits: rum.visits,
			postsPublished: postMonths.get(ym) || 0,
			dynamicsPublished: dynMonths.get(ym) || 0,
		});
	}

	const months = [...monthsAsc].reverse();
	const selectedMonth =
		requestedMonth && monthBuckets.has(requestedMonth)
			? requestedMonth
			: months[0]?.month || curMonth;

	// 全历史累计
	let totalPageViews = 0;
	let totalUniques = 0;
	let totalRequests = 0;
	let totalCachedRequests = 0;
	let totalBytes = 0;
	let totalCachedBytes = 0;
	let totalThreats = 0;
	let total404 = 0;
	let peakDay: { date: string; pageViews: number } | null = null;
	const allCountries = new Map<string, { requests: number; bytes: number }>();

	for (const d of allDates) {
		const r = store.daily[d];
		totalPageViews += r.pageViews;
		totalUniques += r.uniques;
		totalRequests += r.requests;
		totalCachedRequests += r.cachedRequests;
		totalBytes += r.bytes;
		totalCachedBytes += r.cachedBytes;
		totalThreats += r.threats;
		total404 += r.status404;
		if (!peakDay || r.pageViews > peakDay.pageViews) {
			peakDay = { date: r.date, pageViews: r.pageViews };
		}
		for (const [code, cv] of Object.entries(r.countries || {})) {
			const cur = allCountries.get(code) || { requests: 0, bytes: 0 };
			cur.requests += cv.requests;
			cur.bytes += cv.bytes;
			allCountries.set(code, cur);
		}
	}

	let totalRumPageLoads = 0;
	let totalRumVisits = 0;
	for (const r of Object.values(store.rumDaily)) {
		totalRumPageLoads += r.pageLoads;
		totalRumVisits += r.visits;
	}

	let peakMonth: { month: string; pageViews: number } | null = null;
	for (const m of monthsAsc) {
		if (!peakMonth || m.pageViews > peakMonth.pageViews) {
			peakMonth = { month: m.month, pageViews: m.pageViews };
		}
	}

	const historyCountries = [...allCountries.entries()]
		.sort((a, b) => b[1].requests - a[1].requests)
		.slice(0, 12)
		.map(([code, cv]) => ({
			code,
			name: countryName(code),
			requests: cv.requests,
			bytes: cv.bytes,
			share:
				totalRequests > 0
					? Number(((cv.requests / totalRequests) * 100).toFixed(1))
					: 0,
		}));

	// 选中单月明细
	let monthDetail: MonthDetail | null = null;
	const selSummary = monthsAsc.find((m) => m.month === selectedMonth);
	if (selSummary) {
		const selIdx = monthsAsc.findIndex((m) => m.month === selectedMonth);
		const prevSummary = selIdx > 0 ? monthsAsc[selIdx - 1] : null;
		const totalCalDays = daysInMonth(selectedMonth);
		const lastDayToRender =
			selectedMonth === curMonth
				? Math.min(totalCalDays, Number(today.slice(8, 10)))
				: totalCalDays;

		// 爬虫快照：优先取选中月，若无则回落近 28 天
		const crawlerScope = store.crawlerSnapshots[selectedMonth]
			? selectedMonth
			: store.crawlerSnapshots.last28d
				? "last28d"
				: "";
		const crawler = crawlerScope ? store.crawlerSnapshots[crawlerScope] : null;
		const dailyBotMap =
			store.crawlerSnapshots[selectedMonth]?.dailyBots ||
			store.crawlerSnapshots.last28d?.dailyBots ||
			{};

		const dailySeries: MonthDetail["dailySeries"] = [];
		const monthCountryMap = new Map<
			string,
			{ requests: number; bytes: number }
		>();

		for (let day = 1; day <= lastDayToRender; day++) {
			const ds = `${selectedMonth}-${String(day).padStart(2, "0")}`;
			const z = store.daily[ds];
			const rum = store.rumDaily[ds];
			const botDay = dailyBotMap[ds];
			if (z) {
				for (const [code, cv] of Object.entries(z.countries || {})) {
					const cur = monthCountryMap.get(code) || { requests: 0, bytes: 0 };
					cur.requests += cv.requests;
					cur.bytes += cv.bytes;
					monthCountryMap.set(code, cur);
				}
			}
			dailySeries.push({
				date: ds,
				day,
				pageViews: z?.pageViews || 0,
				uniques: z?.uniques || 0,
				requests: z?.requests || 0,
				cachedRequests: z?.cachedRequests || 0,
				bytes: z?.bytes || 0,
				status404: z?.status404 || 0,
				threats: z?.threats || 0,
				googleBotPv: z?.googleBotPv || 0,
				bingBotPv: z?.bingBotPv || 0,
				rumPageLoads: rum?.pageLoads || 0,
				rumVisits: rum?.visits || 0,
				botAi: botDay?.ai || 0,
				botSearch: botDay?.search || 0,
			});
		}

		const countries = [...monthCountryMap.entries()]
			.sort((a, b) => b[1].requests - a[1].requests)
			.slice(0, 12)
			.map(([code, cv]) => ({
				code,
				name: countryName(code),
				requests: cv.requests,
				bytes: cv.bytes,
				share:
					selSummary.requests > 0
						? Number(((cv.requests / selSummary.requests) * 100).toFixed(1))
						: 0,
			}));

		// RUM 细分：优先取选中月；若早于 90 天保留窗口，则展示近 90 天并明确标注
		let rumScope = "";
		let rumScopeLabel = "";
		let rumSnap: RumBreakdownSnapshot | null = null;
		if (store.rumBreakdowns[selectedMonth]) {
			rumScope = selectedMonth;
			rumSnap = store.rumBreakdowns[selectedMonth];
			rumScopeLabel = `${selectedMonth}（${rumSnap.since} ~ ${rumSnap.until}）`;
		} else if (store.rumBreakdowns.last90d) {
			rumScope = "last90d";
			rumSnap = store.rumBreakdowns.last90d;
			rumScopeLabel = `${selectedMonth} 早于 RUM 90 天保留期，当前展示近 90 天（${rumSnap.since} ~ ${rumSnap.until}）`;
		}

		// 渠道归因统计（剔除站内跳转作为外部入站分母）
		const channelTotals = new Map<
			ChannelCategory,
			{ count: number; visits: number }
		>([
			["seo_search", { count: 0, visits: 0 }],
			["geo_ai", { count: 0, visits: 0 }],
			["referral", { count: 0, visits: 0 }],
			["direct", { count: 0, visits: 0 }],
			["internal", { count: 0, visits: 0 }],
		]);
		const topReferers: MonthDetail["topReferers"] = [];
		for (const ref of rumSnap?.referers || []) {
			const cls = classifyReferer(ref.key, store.host);
			const bucket = channelTotals.get(cls.category);
			if (bucket) {
				bucket.count += ref.count;
				bucket.visits += ref.visits;
			}
			if (cls.category !== "internal") {
				topReferers.push({
					host: ref.key || "(direct)",
					label: cls.label,
					category: cls.category,
					count: ref.count,
					visits: ref.visits,
				});
			}
		}

		const externalTotal =
			(channelTotals.get("seo_search")?.count || 0) +
			(channelTotals.get("geo_ai")?.count || 0) +
			(channelTotals.get("referral")?.count || 0) +
			(channelTotals.get("direct")?.count || 0);
		const channels: ChannelSummary[] = (
			["seo_search", "geo_ai", "referral", "direct"] as ChannelCategory[]
		).map((cat) => {
			const t = channelTotals.get(cat) || { count: 0, visits: 0 };
			return {
				category: cat,
				label: CHANNEL_LABELS[cat],
				count: t.count,
				visits: t.visits,
				share:
					externalTotal > 0
						? Number(((t.count / externalTotal) * 100).toFixed(1))
						: 0,
			};
		});

		const totalRumPathHits = (rumSnap?.paths || []).reduce(
			(s, x) => s + x.count,
			0,
		);
		const topPages = (rumSnap?.paths || []).slice(0, 12).map((item) => {
			const info = resolvePathTitle(item.key, titleMap);
			return {
				path: item.key,
				title: info.title,
				slug: info.slug,
				count: item.count,
				visits: item.visits,
				share:
					totalRumPathHits > 0
						? Number(((item.count / totalRumPathHits) * 100).toFixed(1))
						: 0,
			};
		});

		const attribution = (rumSnap?.refererPaths || [])
			.filter((rp) => rp.referer.toLowerCase() !== store.host.toLowerCase())
			.slice(0, 18)
			.map((rp) => {
				const cls = classifyReferer(rp.referer, store.host);
				const info = resolvePathTitle(rp.path, titleMap);
				return {
					referer: rp.referer || "(direct)",
					refererLabel: cls.label,
					category: cls.category,
					path: rp.path,
					title: info.title,
					count: rp.count,
					visits: rp.visits,
				};
			});

		const totalDev = (rumSnap?.devices || []).reduce((s, x) => s + x.count, 0);
		const devices = (rumSnap?.devices || []).map((d) => ({
			key: d.key || "other",
			label: DEVICE_LABELS[d.key] || d.key || "其他",
			count: d.count,
			share: totalDev > 0 ? Number(((d.count / totalDev) * 100).toFixed(1)) : 0,
		}));

		const totalRumCountry = (rumSnap?.countries || []).reduce(
			(s, x) => s + x.count,
			0,
		);
		const rumCountries = (rumSnap?.countries || []).slice(0, 10).map((c) => ({
			code: c.key,
			name: countryName(c.key),
			count: c.count,
			visits: c.visits,
			share:
				totalRumCountry > 0
					? Number(((c.count / totalRumCountry) * 100).toFixed(1))
					: 0,
		}));

		monthDetail = {
			month: selectedMonth,
			summary: selSummary,
			prevSummary,
			dailySeries,
			countries,
			rumScope,
			rumScopeLabel,
			channels,
			topPages,
			topReferers: topReferers.slice(0, 12),
			attribution,
			devices,
			rumCountries,
			crawlerScope,
			crawler,
		};
	}

	const rum90Paths = store.rumBreakdowns.last90d?.paths || [];
	const postAudits = auditPosts(posts, rum90Paths);
	const publishedAudits = postAudits.filter((a) => !a.draft);
	const avgSeoScore =
		publishedAudits.length > 0
			? Math.round(
					publishedAudits.reduce((s, a) => s + a.seoScore, 0) /
						publishedAudits.length,
				)
			: 0;
	const avgGeoScore =
		publishedAudits.length > 0
			? Math.round(
					publishedAudits.reduce((s, a) => s + a.geoScore, 0) /
						publishedAudits.length,
				)
			: 0;

	return {
		config: toPublicConfig(cfg),
		updatedAt: store.updatedAt,
		hasData: allDates.length > 0,
		today,
		selectedMonth,
		months,
		monthDetail,
		history: {
			firstDate: allDates[0] || "",
			lastDate: allDates[allDates.length - 1] || "",
			totalDays: allDates.length,
			totalPageViews,
			totalUniques,
			totalRequests,
			avgCacheHitRate:
				totalRequests > 0
					? Number(((totalCachedRequests / totalRequests) * 100).toFixed(1))
					: 0,
			totalBytes,
			totalCachedBytes,
			totalThreats,
			total404,
			totalRumPageLoads,
			totalRumVisits,
			peakDay,
			peakMonth,
			topCountries: historyCountries,
		},
		postAudits,
		contentOverview: {
			totalPosts: posts.length,
			publishedPosts: publishedAudits.length,
			draftPosts: posts.length - publishedAudits.length,
			totalDynamics: [...dynMonths.values()].reduce((a, b) => a + b, 0),
			avgSeoScore,
			avgGeoScore,
		},
	};
}

/* ----------------------------- 线上 GEO/SEO 体检 ----------------------------- */

function parseRobotsDisallows(robotsText: string): Map<string, string[]> {
	const rules = new Map<string, string[]>();
	let currentAgents: string[] = [];
	for (const rawLine of robotsText.split(/\r?\n/)) {
		const line = rawLine.replace(/#.*$/, "").trim();
		if (!line) {
			currentAgents = [];
			continue;
		}
		const idx = line.indexOf(":");
		if (idx < 0) continue;
		const key = line.slice(0, idx).trim().toLowerCase();
		const val = line.slice(idx + 1).trim();
		if (key === "user-agent") {
			currentAgents.push(val.toLowerCase());
			if (!rules.has(val.toLowerCase())) rules.set(val.toLowerCase(), []);
		} else if (key === "disallow" && val) {
			for (const ag of currentAgents) {
				const list = rules.get(ag) || [];
				list.push(val);
				rules.set(ag, list);
			}
		}
	}
	return rules;
}

const KEY_ROBOTS_BOTS: Array<{
	bot: string;
	category: "geo_ai" | "seo_search";
	note: string;
}> = [
	{ bot: "Googlebot", category: "seo_search", note: "Google 网页搜索" },
	{ bot: "Bingbot", category: "seo_search", note: "Bing / ChatGPT 索引源" },
	{ bot: "Baiduspider", category: "seo_search", note: "百度搜索" },
	{ bot: "OAI-SearchBot", category: "geo_ai", note: "ChatGPT 实时搜索引用" },
	{ bot: "GPTBot", category: "geo_ai", note: "OpenAI 模型索引" },
	{ bot: "Claude-SearchBot", category: "geo_ai", note: "Claude 搜索引用" },
	{ bot: "ClaudeBot", category: "geo_ai", note: "Anthropic 爬虫" },
	{ bot: "PerplexityBot", category: "geo_ai", note: "Perplexity AI 搜索" },
	{ bot: "Google-Extended", category: "geo_ai", note: "Gemini / AI Overviews" },
	{ bot: "KimiBot", category: "geo_ai", note: "Kimi AI 搜索" },
	{ bot: "Bytespider", category: "geo_ai", note: "字节 / 豆包" },
];

export async function checkGeoSeoInfra(): Promise<InfraCheckResult> {
	const site = siteConfig.site_url.replace(/\/+$/, "");
	const ua = "Mozilla/5.0 (compatible; blog-admin-geo-check/1.0)";

	const safeFetch = async (
		url: string,
	): Promise<{ ok: boolean; status: number; text: string }> => {
		try {
			const res = await fetch(url, { headers: { "User-Agent": ua } });
			const text = await res.text();
			return { ok: res.ok, status: res.status, text };
		} catch {
			return { ok: false, status: 0, text: "" };
		}
	};

	const keyUrl = `${site}/${INDEXNOW_KEY}.txt`;
	const [robotsRes, llmsRes, llmsFullRes, sitemapRes, rssRes, keyRes] =
		await Promise.all([
			safeFetch(`${site}/robots.txt`),
			safeFetch(`${site}/llms.txt`),
			safeFetch(`${site}/llms-full.txt`),
			safeFetch(`${site}/sitemap-index.xml`),
			safeFetch(`${site}/rss.xml`),
			safeFetch(keyUrl),
		]);

	const disallows = parseRobotsDisallows(robotsRes.text);
	const starBlocksAll = (disallows.get("*") || []).includes("/");
	const bots = KEY_ROBOTS_BOTS.map((item) => {
		const specific = disallows.get(item.bot.toLowerCase());
		const blocked = specific ? specific.includes("/") : starBlocksAll;
		return {
			bot: item.bot,
			category: item.category,
			allowed: !blocked,
			note: item.note,
		};
	});

	// 统计 sitemap URL 总数
	let sitemapUrlCount = 0;
	if (sitemapRes.ok) {
		const locs = [
			...sitemapRes.text.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g),
		].map((m) => m[1]);
		if (sitemapRes.text.includes("<sitemapindex")) {
			for (const child of locs.slice(0, 5)) {
				const childRes = await safeFetch(child);
				if (childRes.ok) {
					sitemapUrlCount += [...childRes.text.matchAll(/<loc>/g)].length;
				}
			}
		} else {
			sitemapUrlCount = locs.length;
		}
	}

	const postLinkCount = llmsRes.ok
		? [...llmsRes.text.matchAll(/\]\(https?:\/\/[^)]+\/posts\/[^)]+\)/g)].length
		: 0;
	const rssItemCount = rssRes.ok
		? [...rssRes.text.matchAll(/<item\b/gi)].length
		: 0;

	return {
		checkedAt: new Date().toISOString(),
		siteUrl: site,
		robots: {
			ok: robotsRes.ok,
			status: robotsRes.status,
			managedByCloudflare: /BEGIN Cloudflare Managed content/i.test(
				robotsRes.text,
			),
			hasSitemap: /^Sitemap:/im.test(robotsRes.text),
			bots,
		},
		llmsTxt: {
			ok: llmsRes.ok,
			status: llmsRes.status,
			bytes: Buffer.byteLength(llmsRes.text, "utf8"),
			postLinkCount,
		},
		llmsFullTxt: {
			ok: llmsFullRes.ok,
			status: llmsFullRes.status,
			bytes: Buffer.byteLength(llmsFullRes.text, "utf8"),
		},
		sitemap: {
			ok: sitemapRes.ok,
			status: sitemapRes.status,
			urlCount: sitemapUrlCount,
		},
		rss: {
			ok: rssRes.ok,
			status: rssRes.status,
			itemCount: rssItemCount,
		},
		indexNow: {
			ok: keyRes.ok && keyRes.text.trim() === INDEXNOW_KEY,
			status: keyRes.status,
			keyUrl,
		},
	};
}

/* ----------------------------- IndexNow 推送 ----------------------------- */

export async function pushIndexNow(
	inputUrls?: string[],
): Promise<IndexNowPushResult> {
	const siteUrl = new URL(siteConfig.site_url);
	const host = siteUrl.host;
	const keyLocation = new URL(`/${INDEXNOW_KEY}.txt`, siteUrl).href;
	const ua = "Mozilla/5.0 (compatible; blog-admin-indexnow/1.0)";

	let urls = (inputUrls || []).map((u) => u.trim()).filter(Boolean);
	if (urls.length === 0) {
		const idxRes = await fetch(new URL("/sitemap-index.xml", siteUrl).href, {
			headers: { "User-Agent": ua },
		});
		if (!idxRes.ok) {
			throw new Error(`读取线上 sitemap-index.xml 失败：HTTP ${idxRes.status}`);
		}
		const idxXml = await idxRes.text();
		const locs = [...idxXml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map(
			(m) => m[1],
		);
		if (idxXml.includes("<sitemapindex")) {
			const collected: string[] = [];
			for (const child of locs) {
				const cRes = await fetch(child, { headers: { "User-Agent": ua } });
				if (cRes.ok) {
					const cXml = await cRes.text();
					collected.push(
						...[...cXml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map(
							(m) => m[1],
						),
					);
				}
			}
			urls = collected;
		} else {
			urls = locs;
		}
	}

	if (urls.length === 0) {
		throw new Error("没有可提交的 URL");
	}
	for (const u of urls) {
		let parsed: URL;
		try {
			parsed = new URL(u);
		} catch {
			throw new Error(`非法 URL：${u}`);
		}
		if (parsed.host !== host) {
			throw new Error(`URL 不属于本站域名 ${host}：${u}`);
		}
	}

	const keyRes = await fetch(keyLocation, { headers: { "User-Agent": ua } });
	if (!keyRes.ok || (await keyRes.text()).trim() !== INDEXNOW_KEY) {
		throw new Error(`线上 IndexNow 校验文件异常：${keyLocation}`);
	}

	const res = await fetch(INDEXNOW_ENDPOINT, {
		method: "POST",
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"User-Agent": ua,
		},
		body: JSON.stringify({
			host,
			key: INDEXNOW_KEY,
			keyLocation,
			urlList: urls,
		}),
	});
	const body = (await res.text()).trim();
	const ok = res.status === 200 || res.status === 202;
	const message =
		res.status === 200
			? `已成功推送 ${urls.length} 条 URL 到 IndexNow（Bing / Yandex / Naver）`
			: res.status === 202
				? `已接收 ${urls.length} 条 URL（key 异步验证中）`
				: `推送失败：HTTP ${res.status} ${body}`;
	return { status: res.status, ok, message, urls, body };
}

/* -------------------------------- CSV 导出 -------------------------------- */

function csvCell(v: string | number | null): string {
	const s = v === null || v === undefined ? "" : String(v);
	return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportAnalyticsCsv(scope: string): {
	filename: string;
	csv: string;
} {
	const report = buildAnalyticsReport();
	const store = readHistoryStore();
	const today = todayStr();

	if (scope === "daily") {
		const header = [
			"日期",
			"页面浏览量(PV)",
			"每日独立IP(UV)",
			"真实浏览器访问(RUM)",
			"真实会话(RUM)",
			"总请求数",
			"缓存命中率(%)",
			"流量(MB)",
			"404错误数",
			"拦截威胁数",
			"GoogleBot抓取",
			"BingBot抓取",
		];
		const lines = [header.map(csvCell).join(",")];
		for (const d of Object.keys(store.daily).sort().reverse()) {
			const r = store.daily[d];
			const rum = store.rumDaily[d];
			const hit =
				r.requests > 0
					? ((r.cachedRequests / r.requests) * 100).toFixed(1)
					: "0";
			lines.push(
				[
					r.date,
					r.pageViews,
					r.uniques,
					rum?.pageLoads || 0,
					rum?.visits || 0,
					r.requests,
					hit,
					(r.bytes / 1024 / 1024).toFixed(2),
					r.status404,
					r.threats,
					r.googleBotPv,
					r.bingBotPv,
				]
					.map(csvCell)
					.join(","),
			);
		}
		return {
			filename: `blog-analytics-daily-${today}.csv`,
			csv: `\uFEFF${lines.join("\n")}\n`,
		};
	}

	const header = [
		"月份",
		"统计天数",
		"总PV",
		"日均PV",
		"日均PV环比(%)",
		"日UV累计",
		"日均UV",
		"真实浏览器PV(RUM)",
		"真实会话(RUM)",
		"总请求数",
		"缓存命中率(%)",
		"流量(MB)",
		"404错误数",
		"GoogleBot抓取",
		"BingBot抓取",
		"发布文章数",
		"发布动态数",
	];
	const lines = [header.map(csvCell).join(",")];
	for (const m of report.months) {
		lines.push(
			[
				m.month,
				m.days,
				m.pageViews,
				m.avgDailyPv,
				m.avgDailyPvMomPct ?? "",
				m.uniques,
				m.avgDailyUv,
				m.rumPageLoads,
				m.rumVisits,
				m.requests,
				m.cacheHitRate,
				(m.bytes / 1024 / 1024).toFixed(2),
				m.status404,
				m.googleBotPv,
				m.bingBotPv,
				m.postsPublished,
				m.dynamicsPublished,
			]
				.map(csvCell)
				.join(","),
		);
	}
	return {
		filename: `blog-analytics-monthly-${today}.csv`,
		csv: `\uFEFF${lines.join("\n")}\n`,
	};
}
