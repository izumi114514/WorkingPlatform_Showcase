import { Config } from "@remotion/cli/config";

Config.setVideoImageFormat("jpeg");
// 截图质量默认 80，文字边缘会起毛边，成片显糊；95 基本看不出损失，渲染只慢约 4%
Config.setJpegQuality(95);
Config.setOverwriteOutput(true);
