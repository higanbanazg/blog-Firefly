import type {
	AdSlot,
	SidebarLayoutConfig,
	WidgetComponentConfig,
} from "../types/sidebarConfig";
import adsData from "./ads.json";

// 广告位数据放在同目录的 ads.json，没有直接写进下面的数组，理由跟 friends.json
// 一样：pnpm admin 后台要能增删改广告，读写 JSON 是两行代码；而这个文件是带满
// 行注释的嵌套 TS 字面量，让脚本解析再拼回来很容易改坏——何况它还管着个人资料、
// 分类、标签、日历、文章目录，写坏一次整个侧边栏就没了。
//
// 主题原来的广告组件一个字没动。下面只是把 ads.json 的扁平字段翻译成
// Advertisement.astro 本来就吃的那个 AdConfig，空字段一律不输出，让组件走它
// 自己的「没配就不渲染」分支。
const isExternalUrl = (u: string): boolean => /^https?:\/\//i.test(u);

const toAdWidget = (ad: AdSlot): WidgetComponentConfig => ({
	type: "advertisement",
	enable: true,
	showTitle: ad.showTitle,
	position: ad.position,
	showOnPostPage: true,
	specificConfig: {
		ad: {
			...(ad.title ? { title: ad.title } : {}),
			...(ad.content ? { content: ad.content } : {}),
			...(ad.imgSrc
				? {
						image: {
							src: ad.imgSrc,
							alt: ad.imgAlt || ad.title || "",
							...(ad.imgLink
								? { link: ad.imgLink, external: isExternalUrl(ad.imgLink) }
								: {}),
						},
					}
				: {}),
			...(ad.linkText && ad.linkUrl
				? {
						link: {
							text: ad.linkText,
							url: ad.linkUrl,
							external: isExternalUrl(ad.linkUrl),
						},
					}
				: {}),
			closable: ad.closable,
			// displayCount 不开放配置，固定不限次。它的计数键用的是每页随机生成的
			// widgetId，既按页面各算一份、又每次构建全体重置，限次根本限不住；主题
			// 自带的那两个示例取的也是 -1。
			displayCount: -1,
			...(ad.fullBleed ? { padding: { all: "0" } } : {}),
		},
	},
});

// top 位置的广告排在各栏最前面，sticky 位置的广告排在各栏最后面（例如左侧栏的分类/标签下方，
// 即左下角位置；右侧栏的日历/目录下方），避免把原本的侧边栏底部广告位挤到上方。
const adsFor = (
	side: AdSlot["side"],
	position?: AdSlot["position"],
): WidgetComponentConfig[] =>
	(adsData as AdSlot[])
		.filter(
			(a) =>
				a.enabled && a.side === side && (!position || a.position === position),
		)
		.map(toAdWidget);

/**
 * 侧边栏布局配置
 */
export const sidebarLayoutConfig: SidebarLayoutConfig = {
	// 是否启用侧边栏功能
	enable: true,

	// 侧边栏位置：
	// left: 仅显示左侧边栏
	// right: 仅显示右侧边栏
	// both: 双侧边栏，1280px以上同时显示左右，769-1279px根据tabletSidebar配置显示其中一侧
	position: "both",

	// 平板端(769-1279px)显示哪侧侧边栏，仅position为both时生效
	// left: 平板端显示左侧边栏
	// right: 平板端显示右侧边栏
	tabletSidebar: "left",

	// 文章详情页隐藏侧边栏，设为 true 则只在首页等非文章页显示
	hideSidebarOnPostPage: false,

	// 文章详情页保持双侧栏
	// 使用单侧栏(position为left或right)时，是否在文章详情页显示双侧边栏，（hideSidebarOnPostPage需要保持false）
	// 当position为left时开启此项，文章详情页将额外显示右侧边栏
	// 当position为right时开启此项，文章详情页将额外显示左侧边栏
	// 适用在只想用单侧栏，但在文章详情页想用对侧栏的目录等组件的场景
	showBothSidebarsOnPostPage: true,

	// 左侧边栏组件配置列表
	// 组件的渲染顺序完全取决于它们在配置数组中出现的顺序，但top的组件会优先于sticky位置的组件渲染
	// type 组件类型
	// enable 是否启用该组件
	// showTitle 是否显示该组件标题，默认true
	// position 组件位置：top固定顶部，sticky粘性定位(会跟随页面滚动)
	// showOnPostPage 是否在文章详情页显示该组件
	// hideOnNonPostPage 是否在非文章详情页隐藏该组件（true=仅文章详情页显示）
	// specificConfig 组件专属配置
	leftComponents: [
		...adsFor("left", "top"),
		{
			// 组件类型：用户资料组件
			type: "profile",
			// 是否启用该组件
			enable: true,
			// 组件位置
			position: "top",
			// 是否在文章详情页显示
			showOnPostPage: true,
		},
		{
			// 组件类型：公告组件
			type: "announcement",
			// 是否启用该组件
			enable: true,
			// 组件位置
			position: "top",
			// 是否在文章详情页显示
			showOnPostPage: true,
		},
		{
			// 组件类型：分类组件
			type: "categories",
			// 是否启用该组件
			enable: true,
			// 组件位置
			position: "sticky",
			// 是否在文章详情页显示
			showOnPostPage: true,
			// 组件专属配置
			specificConfig: {
				// 折叠阈值：当分类数量超过>5个时自动折叠
				collapseThreshold: 5,
			},
		},
		{
			// 组件类型：标签组件
			type: "tags",
			// 是否启用该组件
			enable: true,
			// 组件位置
			position: "sticky",
			// 是否在文章详情页显示
			showOnPostPage: true,
			// 组件专属配置
			specificConfig: {
				// 折叠阈值：当标签数量超过>10个时自动折叠
				collapseThreshold: 10,
			},
		},
		...adsFor("left", "sticky"),
	],

	// 右侧边栏组件配置列表
	rightComponents: [
		...adsFor("right", "top"),
		{
			// 组件类型：最新动态组件
			type: "dynamic",
			// 是否启用该组件
			enable: true,
			// 组件位置
			position: "top",
			// 是否在文章详情页显示
			showOnPostPage: true,
			// 组件专属配置
			specificConfig: {
				dynamic: {
					// 显示的最新动态数量
					limit: 2,
				},
			},
		},
		{
			// 组件类型：站点统计组件
			type: "stats",
			// 是否启用该组件
			enable: true,
			// 组件位置
			position: "top",
			// 是否在文章详情页显示
			showOnPostPage: false,
		},
		{
			// 组件类型：站点信息组件
			type: "siteInfo",
			// 是否启用该组件
			enable: true,
			// 组件位置
			position: "top",
			// 是否在文章详情页显示
			showOnPostPage: true,
			// 组件专属配置
			specificConfig: {
				siteInfo: {
					// 未能识别的构建平台回退显示文本，可自定义
					unknownBuildPlatform: "Unknown CI",
				},
			},
		},
		{
			// 组件类型：日历组件
			type: "calendar",
			// 是否启用该组件
			enable: true,
			// 是否显示组件标题
			showTitle: false,
			// 组件位置
			position: "sticky",
			// 是否在文章详情页显示
			showOnPostPage: false,
			// 组件专属配置
			specificConfig: {
				calendar: {
					// 是否显示年度文章热力图
					showHeatmap: true,
				},
			},
		},
		{
			// 组件类型：侧边栏目录组件（只在文章详情页显示）
			type: "sidebarToc",
			// 是否启用该组件
			enable: true,
			// 组件位置
			position: "sticky",
			// 是否在文章详情页显示
			showOnPostPage: true,
			// 是否在非文章详情页隐藏
			hideOnNonPostPage: true,
		},
		...adsFor("right", "sticky"),
	],

	// 移动端底部组件配置列表
	// 这些组件只在移动端(<768px)显示在页面底部，独立于左右侧边栏配置
	mobileBottomComponents: [
		...adsFor("mobile"),
		{
			// 组件类型：用户资料组件
			type: "profile",
			// 是否启用该组件
			enable: true,
			// 是否在文章详情页显示
			showOnPostPage: true,
		},
		{
			// 组件类型：公告组件
			type: "announcement",
			// 是否启用该组件
			enable: true,
			// 是否在文章详情页显示
			showOnPostPage: true,
		},
		{
			// 组件类型：分类组件
			type: "categories",
			// 是否启用该组件
			enable: true,
			// 是否在文章详情页显示
			showOnPostPage: true,
			// 组件专属配置
			specificConfig: {
				// 折叠阈值：当分类数量超过5个时自动折叠
				collapseThreshold: 5,
			},
		},
		{
			// 组件类型：标签组件
			type: "tags",
			// 是否启用该组件
			enable: true,
			// 是否在文章详情页显示
			showOnPostPage: true,
			// 组件专属配置
			specificConfig: {
				// 折叠阈值：当标签数量超过20个时自动折叠
				collapseThreshold: 10,
			},
		},
		{
			// 组件类型：最新动态组件
			type: "dynamic",
			// 是否启用该组件
			enable: true,
			// 是否在文章详情页显示
			showOnPostPage: true,
			// 组件专属配置
			specificConfig: {
				dynamic: {
					// 显示的最新动态数量
					limit: 2,
				},
			},
		},
		{
			// 组件类型：站点统计组件
			type: "stats",
			// 是否启用该组件
			enable: true,
			// 是否在文章详情页显示
			showOnPostPage: true,
		},
		{
			// 组件类型：站点信息组件
			type: "siteInfo",
			// 是否启用该组件
			enable: true,
			// 是否在文章详情页显示
			showOnPostPage: true,
			// 组件专属配置
			specificConfig: {
				siteInfo: {
					// 未能识别的构建平台回退显示文本，可自定义
					unknownBuildPlatform: "Unknown CI",
				},
			},
		},
	],
};
