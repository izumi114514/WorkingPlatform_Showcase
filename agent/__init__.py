"""AI 员工执行引擎，按功能分层拆分。对外入口仍是项目根目录的 agent_runtime.py。

分层（只能上层调用下层，不允许互相引用）：
  总入口   agent_runtime.py      看任务类型，交给对应渠道或对话循环
  模型层   model_loop            DeepSeek / Gemini 多轮调工具
  管控层   tool_registry         工具总表与调用分发
           approval              审批判断、主管发布子任务
  工具层   tools_basic / tools_video / tools_narration
  生产渠道 channel_image / channel_tts / channel_wanx / channel_agy
  交付质检 quality_check         成品做完后由另一位 AI 员工检查
  交付规则 delivery              交付回复解析、成品检查（工具层和渠道都会用）
  基础层   execution / sandbox / net

同层之间只允许单向引用：tools_video → tools_narration，channel_wanx → channel_tts。
"""
