// 正式包在这里写入发行用的 API Key。开发模式只读项目根目录 .env，不读这个常量。
export const BUILTIN_API_KEY = "";

// 正式模式允许的玩家输入次数。用尽后游戏会提示充值，开发模式不计数。
// 单位是一次玩家输入，不是一次模型调用。一步里的判断、规划、对白、提示和出图不分别扣减。
// 配额由 director.step 在外面包一层扣。
export const PROD_CALL_QUOTA = 60;
