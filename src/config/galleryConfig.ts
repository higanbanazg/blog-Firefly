import type { GalleryAlbum, GalleryConfig } from "../types/galleryConfig";
import albumsData from "./gallery.json";

// 相册配置
// 相册列表本体放在同目录的 gallery.json（与 friends.json / ads.json 同理），
// 方便 pnpm admin 后台直接增删改相册元信息与上传照片到 public/gallery/<id>/。
export const galleryConfig: GalleryConfig = {
	// 相册列表
	albums: albumsData as GalleryAlbum[],

	// 瀑布流最小列宽(px)，浏览器根据容器宽度自动计算列数，默认 240
	// 值越小列数越多，值越大列数越少
	columnWidth: 240,
};
