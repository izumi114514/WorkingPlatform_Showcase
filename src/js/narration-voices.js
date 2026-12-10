(function (global) {
  const Workbench = global.Workbench = global.Workbench || {};

  // Prebuilt studio voices for the Gemini speech generation tool.
  // https://ai.google.dev/gemini-api/docs/speech-generation#prebuilt-voices
  const gemini = [
    ['Kore', '坚定'], ['Zephyr', '明亮'], ['Charon', '资讯解说'],
    ['Puck', '轻快'], ['Fenrir', '兴奋'], ['Leda', '年轻'],
    ['Orus', '坚定'], ['Aoede', '轻松'], ['Callirrhoe', '随和'],
    ['Autonoe', '明亮'], ['Enceladus', '气声'], ['Iapetus', '清晰'],
    ['Umbriel', '随和'], ['Algieba', '圆润'], ['Despina', '圆润'],
    ['Erinome', '清晰'], ['Algenib', '沙哑'], ['Rasalgethi', '资讯解说'],
    ['Laomedeia', '轻快'], ['Achernar', '柔和'], ['Alnilam', '坚定'],
    ['Schedar', '平稳'], ['Gacrux', '成熟'], ['Pulcherrima', '直接'],
    ['Achird', '友好'], ['Zubenelgenubi', '随意'], ['Vindemiatrix', '温和'],
    ['Sadachbia', '活泼'], ['Sadaltager', '知识解说'], ['Sulafat', '温暖'],
  ];

  // System voices for qwen3-tts-flash (non-realtime).
  // https://www.alibabacloud.com/help/zh/model-studio/qwen-tts-voice-list
  const qwen = [
    ['Cherry', '亲切自然'], ['Serena', '温柔'], ['Ethan', '温暖有活力'],
    ['Chelsie', '动漫感'], ['Momo', '俏皮'], ['Vivian', '率直'],
    ['Moon', '爽朗'], ['Maia', '知性柔和'], ['Kai', '舒缓'],
    ['Nofish', '少卷舌'], ['Bella', '活泼'], ['Jennifer', '美式英语'],
    ['Ryan', '戏剧感'], ['Katerina', '成熟'], ['Aiden', '美式英语'],
    ['Eldric Sage', '沉稳长辈'], ['Mia', '柔软'], ['Mochi', '机敏'],
    ['Bellona', '洪亮'], ['Vincent', '低沉沙哑'], ['Bunny', '童声感'],
    ['Neil', '新闻播报'], ['Elias', '知识讲解'], ['Arthur', '朴实叙事'],
    ['Nini', '软糯'], ['Seren', '安抚'], ['Pip', '顽皮少年'],
    ['Stella', '少女音'], ['Bodega', '西班牙风格'], ['Sonrisa', '拉美风格'],
    ['Alek', '俄语风格'], ['Dolce', '意大利风格'], ['Sohee', '韩语风格'],
    ['Ono Anna', '日语风格'], ['Lenn', '德语风格'], ['Emilien', '法语风格'],
    ['Andre', '自然沉稳'], ['Radio Gol', '足球解说'], ['Jada', '上海话'],
    ['Dylan', '北京话'], ['Li', '南京话'], ['Marcus', '陕西话'],
    ['Roy', '闽南语'], ['Peter', '天津话'], ['Sunny', '四川话'],
    ['Eric', '四川话'], ['Rocky', '粤语'], ['Kiki', '粤语'],
  ];

  Workbench.narrationVoiceCatalog = {
    gemini: { model: 'gemini-2.5-flash-preview-tts', voices: gemini, defaultVoice: 'Kore' },
    qwen: { model: 'qwen3-tts-flash', voices: qwen, defaultVoice: 'Cherry' },
  };
})(window);
