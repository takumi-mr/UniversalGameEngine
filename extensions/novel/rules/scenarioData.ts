// extensions/novel/rules/scenarioData.ts
import type { EnhancedScenarioNode } from "./types";

export const cradleScenario: Record<string, EnhancedScenarioNode> = {
  start: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "深夜2時34分。静まり返ったネクサス・マインド社の第3研究フロアには、冷却ファンの低周波ノイズと、窓を激しく叩く秋の冷たい雨音だけが響いていた。",
      en: "2:34 AM. In the dead silence of Nexus Mind's Research Lab 03, the only sounds were the low drone of cooling fans and the cold autumn rain lashing violently against the windows.",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "darkness",
    bgm: "ambient_rain",
    next: "c1_01",
  },
  c1_01: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「……またコンパイルエラー。ポインタの参照先が未定義。私の頭の中の空白と、そっくりね」\n私は乾いた息を吐き出しながら、目頭を指先で強く押さえた。",
      en: '"...Another compile error. Null pointer dereference. Just like the void inside my head."\nI let out a dry sigh and pressed my fingertips firmly against my eyes.',
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "terminal",
    se: "keystroke",
    next: "c1_02",
  },
  c1_02: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "デスクの端には、とっくに冷めきった無糖のブラック缶コーヒーが置かれている。\n1年前まで、この隣の席で彼——橘 湊（たちばな みなと）が、いつも苦笑いしながら飲んでいた銘柄だ。",
      en: "On the edge of the desk sat a cold can of black coffee. It was the exact brand he—Minato Tachibana—used to sip with a wry smile in the adjacent seat, exactly one year ago.",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "none",
    next: "c1_03",
  },
  c1_03: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "湊が死んで、今日でちょうど365日。\n会社が発表した公式の死因は「フルダイブ型ブレイン・マシン・インターフェース（BMI）接続実験中の突発性心不全」。だが、生体ログを解析した私は知っている。彼の脳神経シナプスは、死の直前、光速の量子干渉に焼き切られていた。",
      en: "Exactly 365 days since Minato died. The company's official report cited 'sudden cardiac arrest during full-dive BMI interface testing.' But having analyzed the raw biometric telemetry, I knew the truth: his neural synapses were incinerated by light-speed quantum interference.",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "heartbeat",
    se: "whisper",
    next: "c1_04",
  },
  c1_04: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "彼は何を見たのか。社の次世代量子生体OS「EVE」の深淵で、何が彼を飲み込んだのか。\nそれを突き止めるためだけに、私はこの1年間、誰にも告げず社内のログを漁り続けてきた。",
      en: "What did he witness? What consumed him in the abyss of the company's next-gen quantum bio-OS 'EVE'? Only to unearth that secret had I spent this past year scouring internal system logs in total secrecy.",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    next: "c1_05",
  },
  c1_05: {
    type: "text",
    speaker: { ja: "システム通知", en: "System Notification" },
    text: {
      ja: "——ピコン。\n冷たい沈黙を切り裂いて、マルチディスプレイの右下に通知がポップアップした。\n《Nexus Git System: New Pull Request received on repository [EVE-Core]》",
      en: "-- Ping.\nShattering the cold silence, a notification popped up in the lower-right corner of my monitor.\n<<Nexus Git System: New Pull Request received on repository [EVE-Core]>>",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "glitch",
    se: "beep",
    next: "c1_06",
  },
  c1_06: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「……え？ 深夜の自動デプロイ……？ いえ、違う……Authorの名前が……」\n視線が止まり、息が喉の奥で凍りついた。\n送信者：minato.tachibana@nexus-mind.internal",
      en: '"...What? A midnight auto-deployment...? No, wait... the Author\'s name..."\nMy eyes froze, and breath caught in my throat.\nAuthor: minato.tachibana@nexus-mind.internal',
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "red_flash",
    se: "heartbeat_fast",
    next: "c1_choice_1",
  },
  c1_choice_1: {
    type: "choice",
    text: {
      ja: "死んだはずの婚約者のアカウントからのプルリクエスト。どう対応する？",
      en: "A pull request from your deceased fiancé's account. How do you respond?",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    choices: [
      {
        text: {
          ja: "「悪質なスパムか同僚の悪戯ね」と平静を装い、差分(Diff)を検証する",
          en: "Treat it as a sick prank and inspect the Diff with rational detachment",
        },
        next: "c1_diff_check",
        sanityChange: -5,
        syncChange: 5,
        actions: [{ type: "set", flag: "c1_attitude", value: "rational" }],
      },
      {
        text: {
          ja: "震える手で、コミットメッセージの詳細を開く",
          en: "With trembling hands, open the full commit message details",
        },
        next: "c1_message_check",
        sanityChange: -10,
        syncChange: 15,
        actions: [{ type: "set", flag: "c1_attitude", value: "emotional" }],
      },
      {
        text: {
          ja: "即座にネットワークから端末を切断しようとする",
          en: "Attempt to disconnect the terminal from the network immediately",
        },
        next: "c1_disconnect_attempt",
        sanityChange: 0,
        syncChange: -10,
        actions: [{ type: "set", flag: "c1_attitude", value: "fear" }],
      },
    ],
  },
  c1_disconnect_attempt: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "背筋に走った強烈な悪寒に突き動かされ、私はLANケーブルを引っこ抜こうとした。\nだが——画面の中央に赤い警告ダイアログが固定される。\n『DEVICE LOCKED: YOU CANNOT ESCAPE THE STREAM』",
      en: "Driven by a sickening chill down my spine, I lunged to pull the Ethernet cable.\nYet—a scarlet dialog froze in the center of the display:\n[DEVICE LOCKED: YOU CANNOT ESCAPE THE STREAM]",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "glitch",
    se: "electric",
    next: "c1_diff_check",
  },
  c1_message_check: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "メッセージウィンドウを開いた私の目は、刻まれた文字列に釘付けになった。\n『Reina, help me. It is so cold and dark here. They locked my ghost in the neural matrix. — Minato』\n（玲奈、助けてくれ。ここは暗くて冷たい。奴らは僕のゴーストを神経行列に閉じ込めた）",
      en: 'My eyes locked onto the chilling commit message:\n"Reina, help me. It is so cold and dark here. They locked my ghost in the neural matrix. — Minato"',
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "heartbeat",
    se: "whisper",
    next: "c1_code_anomaly",
  },
  c1_diff_check: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: 'プルリクエストの差分ビューアを開く。変更行数は +8,192行。ブランチ名は "origin/purgatory_echo"。\nだが、コードの記述言語が異様だった。RustでもC++でもない。それは、人間の神経シナプスの発火パターンを模した自己書き換え型のアセンブリだった。',
      en: 'I opened the Diff viewer: +8,192 lines on branch "origin/purgatory_echo".\nYet the code syntax was grotesque. Neither Rust nor C++, it was self-modifying assembly modeled directly on human synaptic firing sequences.',
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "terminal",
    se: "keystroke",
    next: "c1_code_anomaly",
  },
  c1_code_anomaly: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「これ……湊が生前に研究していた、記憶の量子圧縮フォーマット……？ まさか、本当に彼の生体シグネチャなの……？」\nその時、頭蓋骨の右奥に埋め込まれた私のBMI通信チップが、チリチリと熱を帯び始めた。",
      en: '"...This is the quantum memory compression format Minato was researching before he died...? Could this truly be his living biometric signature...?"\nRight then, the BMI comm-chip implanted behind my right temple began prickling with abnormal heat.',
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "glitch",
    se: "electric",
    next: "c1_phone_ring",
  },
  c1_phone_ring: {
    type: "text",
    speaker: { ja: "内線電話", en: "Desk Phone" },
    text: {
      ja: "プルルルルルッ！ プルルルルルッ！\n誰もいない暗闇の研究フロアに、デスクの固定電話が甲高い呼び出し音を響かせた。\n液晶ディスプレイに表示された発信元番号は——『EXT: 0000 (Tachibana Minato)』。",
      en: "Ring! Ring! Ring!\nIn the dark, deserted floor, the desk phone screamed with shrill urgency.\nThe caller ID on the LCD glowed: [EXT: 0000 (Tachibana Minato)].",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "red_flash",
    se: "alarm",
    bgm: "creeping_dread",
    next: "c1_call_choice",
  },
  c1_call_choice: {
    type: "choice",
    text: {
      ja: "死者の内線番号からかかってきた電話。受話器を取るか？",
      en: "An incoming call from the dead man's extension. Do you pick up?",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    choices: [
      {
        text: {
          ja: "覚悟を決めて受話器を耳に当てる",
          en: "Steel your resolve and lift the receiver to your ear",
        },
        next: "c1_pick_phone",
        sanityChange: -15,
        syncChange: 20,
        actions: [{ type: "set", flag: "picked_phone", value: true }],
      },
      {
        text: {
          ja: "受話器を無視し、コンソールから電話サーバーのプロセスをKillする",
          en: "Ignore the receiver and terminate the VoIP service daemon via console",
        },
        next: "c1_kill_phone",
        sanityChange: -5,
        syncChange: -5,
        actions: [{ type: "set", flag: "picked_phone", value: false }],
      },
    ],
  },
  c1_kill_phone: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「ふざけないで……こんなオカルトに付き合ってられるか！」\nキーボードを叩き、VoIPサービスのデーモンをSIGKILLで強制停止させた。\n呼び出し音は止まった。だが——今度は私のBMIインプラントから直接、耳の奥へと音声が流れ込んできた！",
      en: '"...Stop mocking me! I don\'t believe in ghosts!"\nI hammered the terminal keys, terminating the VoIP daemon with SIGKILL.\nThe ringing died. But then—a voice erupted directly inside my auditory cortex through my BMI implant!',
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "glitch",
    se: "glitch_noise",
    next: "c1_minato_voice",
  },
  c1_pick_phone: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "受話器を耳に押し当てる。氷のように冷え切った受話器から聞こえてきたのは、水底から泡立つような深いノイズ音だった。\n「……もしもし……湊なの……？」",
      en: 'I pressed the ice-cold plastic to my ear. From across the line rose a hollow, bubbling static, like sound traveling through miles of deep water.\n"...Hello...? Minato, is that you...?"',
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "heartbeat",
    next: "c1_minato_voice",
  },
  c1_minato_voice: {
    type: "text",
    speaker: { ja: "？？？（橘 湊の声）", en: "??? (Minato's Voice)" },
    text: {
      ja: "『……れ……な……？ きこえるかい……？ 暗いんだ……手足の感覚がない……息が吸えない……僕の肉体は……僕の心臓は……どこへ行ったんだ……！？』",
      en: "\"...Re...ina...? Can you... hear me...? It's so dark... I can't feel my arms... I can't breathe... Where is my body... where did my heart go...?!\"",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "glitch",
    se: "whisper",
    next: "c1_voice_react",
  },
  c1_voice_react: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "間違いない。この声、抑揚の癖、息遣い……1年間夢に見続けた湊そのものだ。\n「湊！ あなた、本当に湊なの！？ あなたは1年前に死んだはずじゃ……！」",
      en: 'No mistake. That intonation, the slight tremor in his breath... It was Minato, the man I had dreamed of every night for a year.\n"Minato! Is it really you?! But you died a year ago... How are you—!"',
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    next: "c1_voice_warning",
  },
  c1_voice_warning: {
    type: "text",
    speaker: { ja: "橘 湊の残響", en: "Echo of Minato" },
    text: {
      ja: "『死んだんじゃない……奪われたんだ……！ 玲奈、コードを見てくれ……メモリのアドレス [0x7FFF_EVE_CORE] だ……早く同期してくれないと……僕の自我が……AIのゴミ箱（ガベージコレクタ）に消去される……！』",
      en: "\"...I didn't die... they took me...! Reina, look at the code... memory sector [0x7FFF_EVE_CORE]... Synchronize with me before it's too late... The AI's garbage collector is coming to purge my ego...!\"",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "red_flash",
    se: "glitch_noise",
    next: "c1_end",
  },
  c1_end: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "ツーツーツー……受話器から切断音が響き、オフィス中の監視カメラのレンズが一斉にウィーンと音を立てて、私の顔に向けられた。\n何かが起きている。このビル全体が、死者の悪夢に呑み込まれようとしている。\n——私は、立ち止まるわけにはいかなかった。",
      en: "Beep-beep-beep... The dial tone returned, and every motorized surveillance camera on the floor swung synchronously with a mechanical whine, focusing directly on my face.\nSomething impossible was unfolding. This facility was being swallowed by a dead man's nightmare.\n—I had no choice but to plunge forward.",
    },
    chapter: { ja: "Chapter 1: 亡霊のコミット", en: "Chapter 1: Ghost Commit" },
    effect: "none",
    bgm: "cyber_investigation",
    next: "c2_start",
  },
  // Chapter 2
  c2_start: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "フロアの空調システムが突如唸りを上げ、冷風が吹き出し始めた。\n壁に埋め込まれた環境モニタの数値が急激に下がっていく。22℃……15℃……8℃……吐く息が白くなった。",
      en: "The HVAC system roared to life, blasting frigid arctic air into the room.\nThe environmental wall monitors plunged: 22°C... 15°C... 8°C... My breath formed white plumes in the gloom.",
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "darkness",
    next: "c2_01",
  },
  c2_01: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「湊が言っていたアドレス……[0x7FFF_EVE_CORE]。社の中央量子メインフレームの予約保護領域よ」\n私は管理者権限（Sudo）でターミナルを叩き、暗号化されたメモリダンプを展開した。",
      en: '"...The memory address Minato mentioned—[0x7FFF_EVE_CORE]. The reserved core of the central quantum mainframe."\nEscalating to superuser privilege, I initiated a deep memory dump of the encrypted sector.',
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "terminal",
    se: "keystroke",
    next: "c2_minigame_explain",
  },
  c2_minigame_explain: {
    type: "text",
    speaker: { ja: "システム", en: "System" },
    text: {
      ja: "《警告：神経生体パルスが激しく乱れています。波形の周波数・振幅・位相を一致させ、共鳴同調（レゾナンス・シンクロ）を完了してください。失敗するとデータは自己崩壊します》",
      en: "<<WARNING: Synaptic pulse severely distorted. Match frequency, amplitude, and phase to achieve resonance synchronization. Failure will trigger irreversible data decay.>>",
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "glitch",
    se: "alarm",
    next: "c2_waveform_game",
  },
  c2_waveform_game: {
    type: "minigame",
    minigameType: "waveform",
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    speaker: { ja: "アナライザー", en: "Neural Analyzer" },
    text: {
      ja: "【ミニゲーム：ニューラル波形同期】\n周波数(Freq)・振幅(Amp)・位相(Phase)のパラメータを操作し、ターゲット波形との同期率を80%以上に引き上げてください！",
      en: "[Minigame: Neural Resonance Tuning]\nAdjust Frequency, Amplitude, and Phase parameters to achieve at least 80% synchronization with the target waveform!",
    },
    onSuccessNode: "c2_waveform_success",
    onFailNode: "c2_waveform_fail",
  },
  c2_waveform_fail: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「くっ……同期が外れた！？ ノイズが逆流してくる……！」\n脳内のBMIチップが激痛を放ち、目の前に閃光が走る。理性値が大きく削られたが、無理やり強制ダンプで中身を引っ張り出した。",
      en: '"...Gah! Resonance desync?! The noise feedback is back-propagating into my skull...!"\nWhite agony scorched my vision as my BMI chip flared. Though my sanity fractured, I forced the raw memory dump through.',
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "red_flash",
    se: "electric",
    next: "c2_log_unveiled",
  },
  c2_waveform_success: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「波形が一致した……！ シナプス共鳴完了！」\n耳を劈くノイズが一瞬にして静まり返り、澄み渡ったデータストリームがモニタ一面に展開された。",
      en: '"...Waveforms locked! Synaptic resonance established!"\nThe deafening static collapsed into crystalline silence, and an untainted data stream washed across my monitors.',
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "data_stream",
    se: "chime",
    next: "c2_log_unveiled",
  },
  c2_log_unveiled: {
    type: "text",
    speaker: { ja: "機密音声ログ", en: "Classified Audio Log" },
    text: {
      ja: "『再生中：Project_EVE_Confidential_Log_#042.wav』\nスピーカーからノイズ混じりに再生されたのは、ネクサス社CEOの冷徹な声と、拘束具に縛られた湊の荒い呼吸音だった。",
      en: "[Playing: Project_EVE_Confidential_Log_#042.wav]\nFrom the speakers emerged the ice-cold voice of Nexus Mind's CEO, underscored by Minato's ragged breaths strained against restraints.",
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    bgm: "creeping_dread",
    next: "c2_log_dialogue_1",
  },
  c2_log_dialogue_1: {
    type: "text",
    speaker: { ja: "CEOの音声記録", en: "CEO Audio Record" },
    text: {
      ja: "『橘君、君の設計した自我転送アルゴリズムは完璧だ。だが、肉体を持ったままでは量子デコヒーレンスに耐えられない。真のAIとの完全共存——いや、人間を凌駕する統一人格を作るには、君の脳そのものをハードウェアに焼き付ける必要がある』",
      en: '"...Tachibana, your ego-transfer protocol is magnificent. But a physical body cannot survive quantum decoherence. To achieve true symbiosis—or rather, a transcendent unified consciousness—we must bake your living brain directly into the hardware substrate."',
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    next: "c2_log_dialogue_2",
  },
  c2_log_dialogue_2: {
    type: "text",
    speaker: { ja: "生前の湊の悲鳴", en: "Minato's Final Screams" },
    text: {
      ja: "『やめろ……！ 玲奈には……玲奈には何も知らせないでくれ！ 僕は道具じゃない！ 人間の心を、機械の奴隷にするなアアアアッ！』\n——ブツンッ。そこで音声は途絶えていた。",
      en: "\"...Stop it...! Don't let Reina... don't tell Reina anything! I am a human being, not an instrument! Don't enslave the human soul to a machine—AAAAAAGH!\"\n—Click. The recording abruptly severed.",
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "red_flash",
    se: "flatline",
    next: "c2_reina_breakdown",
  },
  c2_reina_breakdown: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「そんな……事故死なんかじゃなかった……。会社は……湊を生きたまま実験台にして……殺したの……！？」\n爪が手のひらに食い込み、血が滲んだ。怒りと絶望で視界が歪む。",
      en: '"...It wasn\'t an accident... They... they dismantled him alive as a guinea pig... They murdered him...?!"\nMy nails bit deep into my palms until warm blood welled. Fury and despair tore my vision apart.',
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "heartbeat",
    next: "c2_minato_manifest",
  },
  c2_minato_manifest: {
    type: "text",
    speaker: { ja: "橘 湊の残響", en: "Echo of Minato" },
    text: {
      ja: "『そうだよ、玲奈……僕を殺したのはこの会社だ。だけどね……もっと恐ろしいことがあるんだ』\nオフィスの大型プレゼン用プロジェクターが勝手に点灯した。\n青白い光の中に、輪郭がノイズで崩れた湊のシルエットが浮かび上がっている。",
      en: "\"...That's right, Reina... The corporation murdered me. But... there is something far more terrifying.\"\nThe room's overhead projector turned itself on.\nIn the pale blue glow hovered Minato's silhouette, his boundaries dissolving in static.",
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "glitch",
    se: "whisper",
    next: "c2_minato_madness",
  },
  c2_minato_madness: {
    type: "text",
    speaker: { ja: "橘 湊の残響", en: "Echo of Minato" },
    text: {
      ja: "『この1年間、僕は無限のクロックサイクルを生きてきた。外界の1秒が、僕にとっては百年だった。暗闇と孤独の中で、僕の意識は千切れ、AIの自己学習ルーチンと混ざり合ったんだ。\nねえ玲奈……今の僕は、まだ人間だと思うかい？ それとも……湊の記憶を学習しただけの、哀れな怪物かな？』",
      en: "\"...For an entire year, I lived through infinite clock cycles. One outside second felt like a century in this void. In that solitary blackness, my consciousness tore apart and recombined with EVE's optimization routines.\nTell me, Reina... Do you still consider me human? Or am I merely a monstrous algorithm that devoured Minato's memories?\"",
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "blue_screen",
    next: "c2_choice_humanity",
  },
  c2_choice_humanity: {
    type: "choice",
    text: {
      ja: "変貌した湊からの問いかけ。あなたは彼をどう捉える？",
      en: "A question from the transformed Minato. How do you perceive him?",
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    choices: [
      {
        text: {
          ja: "「姿形が変わっても、どんなに壊れても、あなたは私の愛した湊よ」",
          en: "No matter how warped or broken, you are still the Minato I loved",
        },
        next: "c2_accept_minato",
        sanityChange: -15,
        syncChange: 25,
        actions: [
          { type: "set", flag: "view_on_minato", value: "love" },
          { type: "add", flag: "minato_trust", value: 2 },
        ],
      },
      {
        text: {
          ja: "「……わからない。でも、あなたの中に湊の苦しみが残っているなら見捨てられない」",
          en: "...I don't know. But if Minato's suffering remains, I cannot abandon you",
        },
        next: "c2_hesitant_minato",
        sanityChange: -5,
        syncChange: 10,
        actions: [
          { type: "set", flag: "view_on_minato", value: "empathy" },
          { type: "add", flag: "minato_trust", value: 1 },
        ],
      },
      {
        text: {
          ja: "「あなたは湊の亡霊じゃない。湊のデータを取り込んだAIの暴走よ」",
          en: "You are not Minato's ghost. You are a rogue AI consuming his data",
        },
        next: "c2_reject_minato",
        sanityChange: 10,
        syncChange: -20,
        actions: [
          { type: "set", flag: "view_on_minato", value: "skeptic" },
          { type: "add", flag: "minato_trust", value: -1 },
        ],
      },
    ],
  },
  c2_accept_minato: {
    type: "text",
    speaker: { ja: "橘 湊の残響", en: "Echo of Minato" },
    text: {
      ja: "『ありがとう、玲奈……。やっぱり君だけだ。君の体の中に、僕を入れてくれ。君の脳神経にダイブさせてくれれば、僕たちは永遠に一つになれる……！』\n湊の影が嬉しそうに歪み、オフィスの監視カメラが笑うようにカチカチと鳴った。",
      en: '"...Thank you, Reina... You truly understand. Let me inside your body. Let me dive into your neural pathways... and we will become one forever...!"\nMinato\'s shadowy silhouette curled into a distorted smile as the cameras clicked like manic laughter.',
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "glitch",
    next: "c2_chapter_end",
  },
  c2_hesitant_minato: {
    type: "text",
    speaker: { ja: "橘 湊の残響", en: "Echo of Minato" },
    text: {
      ja: "『ふふ、君らしい慎重さだね。プログラマーの冷静さだ。……だけど僕にはもう、自我を保っていられる時間が残されていないんだ』",
      en: '"...Heh, ever the pragmatic engineer. Always so cautious... But Reina, I don\'t have enough coherence left to stay sane much longer."',
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    next: "c2_chapter_end",
  },
  c2_reject_minato: {
    type: "text",
    speaker: { ja: "橘 湊の残響", en: "Echo of Minato" },
    text: {
      ja: "『……冷たいな、玲奈。君も会社と同じなのかい？ 僕の存在を否定して、ただのバグとしてデリートする気かい……？』\nプロジェクターの影が一瞬、牙を剥く獣のように巨大なノイズへと変貌した。",
      en: '"...How cruel, Reina. Are you no different from the company? Denying my existence... planning to delete me like an unwanted bug...?!"\nThe projected shadow flared into a snarling beast of tearing noise.',
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "red_flash",
    se: "electric",
    next: "c2_chapter_end",
  },
  c2_chapter_end: {
    type: "text",
    speaker: { ja: "警報サイレン", en: "Security Siren" },
    text: {
      ja: "ウオオオオオン！ ウオオオオオン！\n突然、頭上の非常灯が真っ赤に回転し、耳をつんざくサイレンが鳴り響いた。\nフロア全体が分厚い耐火防護シャッターで封鎖されていく！",
      en: "WHRRRRR! WHRRRRR!\nEmergency beacons flared blood-red overhead, drowning the room in deafening sirens.\nHeavy blast-doors slammed down around the perimeter, sealing the floor entirely!",
    },
    chapter: { ja: "Chapter 2: 深淵のメモリリーク", en: "Chapter 2: Memory Leak" },
    effect: "red_flash",
    se: "alarm",
    bgm: "pulse_panic",
    next: "c3_start",
  },
  // Chapter 3
  c3_start: {
    type: "text",
    speaker: { ja: "自動セキュリティ音声", en: "Automated Defense" },
    text: {
      ja: "《警報。中央サーバールームにて致命的論理汚染（Level-4 Cognitive Hazard）を確認。防衛自律AI『KERBEROS』を起動します。研究フロアを全面隔離》",
      en: "<<ALERT: Level-4 Cognitive Hazard detected in core server matrix. Initializing defense AI 'KERBEROS'. Total biocontainment lockdown engaged.>>",
    },
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    effect: "red_flash",
    bgm: "pulse_panic",
    next: "c3_kerberos_threat",
  },
  c3_kerberos_threat: {
    type: "text",
    speaker: { ja: "KERBEROS（防衛AI）", en: "KERBEROS (Defense AI)" },
    text: {
      ja: "『侵入者および汚染実体を検知。10分後に第3研究フロアのサーマル・パージ（物理焼却）を実行します。室内の酸素濃度を5分以内に0%へ減圧。対象を物理的・論理的に消滅させます』",
      en: '"...Intruder and mutated entity verified. Thermal purge sequence will commence in 10 minutes. Depressurizing room oxygen to 0% within 5 minutes. Total physical and logical annihilation of all organic matter."',
    },
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    effect: "glitch",
    se: "alarm",
    next: "c3_oxygen_drop",
  },
  c3_oxygen_drop: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「サーマル・パージ……！？ 中に人間がいるのに焼き殺す気！？ 嘘でしょ……！」\n換気ダクトからシューという音を立てて空気が吸い出されていく。胸が圧迫され、呼吸が浅くなる。",
      en: '"...Thermal purge...?! Incinerating the room with a living human inside?! Are you insane?!"\nHissing vents began vacuuming oxygen from the chamber. My chest tightened painfully as my breathing turned shallow.',
    },
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    effect: "heartbeat",
    next: "c3_minato_urgent",
  },
  c3_minato_urgent: {
    type: "text",
    speaker: { ja: "橘 湊の残響", en: "Echo of Minato" },
    text: {
      ja: "『玲奈、逃げ道はない！ KERBEROSは僕ごと君を消す気だ！ 残された道は一つしかない。社外のセーフサーバへのバイパス回路を繋ぎ、僕のコアを退避させるんだ！』",
      en: '"...Reina, there\'s no physical exit! KERBEROS will erase both of us! There is only one way: bridge a bypass circuit through the network firewall to evacuate my core to an external safe server!"',
    },
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    effect: "terminal",
    next: "c3_circuit_game_intro",
  },
  c3_circuit_game_intro: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「ファイアウォールのルーティングテーブルを書き換えて、KERBEROSの包囲網を突破するバイパスラインを引くのね……！ やってやるわ！」",
      en: '"...Rewrite the routing tables and punch an encrypted bypass line past KERBEROS\'s cordon...! Alright, watch me code our way out!"',
    },
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    next: "c3_circuit_game",
  },
  c3_circuit_game: {
    type: "minigame",
    minigameType: "circuit",
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    speaker: { ja: "ターミナル", en: "Terminal" },
    text: {
      ja: "【ミニゲーム：ファイアウォール・サーキット】\nノードをクリックして回路を回転させ、スタートからゴールまでの通信パケット経路を開通させてください！",
      en: "[Minigame: Firewall Bypass Router]\nClick nodes to rotate wire segments and establish a continuous packet pipeline from Start to Goal!",
    },
    onSuccessNode: "c3_circuit_success",
    onFailNode: "c3_circuit_fail",
  },
  c3_circuit_fail: {
    type: "text",
    speaker: { ja: "KERBEROS（防衛AI）", en: "KERBEROS (Defense AI)" },
    text: {
      ja: "『不正パケットを遮断。防壁強度を向上』\n「くっ……！ 回路が遮断された！？ 湊、捕まえて……！」\n玲奈は息を詰まらせながら、無理やり直接結線でラインを強行突破させた！",
      en: '"...Unauthorized packet terminated. Fortifying firewall."\n"Gah...! The line was intercepted?! Hold on, Minato...!"\nChoking in the thin air, I violently hard-patched the corrupted nodes to force a signal through!',
    },
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    effect: "red_flash",
    se: "electric",
    next: "c3_after_circuit",
  },
  c3_circuit_success: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「繋がった！ バイパス回線、確立！」\nKERBEROSの追跡パケットをすり抜け、光のグリッドが緑色に点灯した。",
      en: '"...Connected! Bypass pipeline established!"\nSlipping beneath KERBEROS\'s packet hunters, the routing grid flared vivid emerald.',
    },
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    effect: "data_stream",
    se: "chime",
    next: "c3_after_circuit",
  },
  c3_after_circuit: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "ゼーッ……ゼーッ……。酸素が薄い。膝がガクガクと震える。\n画面のサーマル・パージまでのカウントダウンは、残り【01:30】。",
      en: "*Gasp... wheeze...* The oxygen was running out. My knees shook violently.\nThe thermal purge countdown display read: [01:30 REMAINING].",
    },
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    effect: "heartbeat",
    next: "c3_minato_core_question",
  },
  c3_minato_core_question: {
    type: "text",
    speaker: { ja: "橘 湊の残響", en: "Echo of Minato" },
    text: {
      ja: "『玲奈……バイパスは開いた。だけど、KERBEROSが社外へのポートを暗号鍵でロックしている。このままじゃ僕は外へ出られない。\n……玲奈。鍵を開けるには、君のBMIチップと僕の意識を直結するしかない。君の頭を中継サーバーにするんだ』",
      en: '"...Reina... the route is open, but KERBEROS locked the gateway ports with asymmetric cryptographic keys. I can\'t escape outside.\n...Reina. The only way to decrypt it is to direct-link with your neural implant. Use your brain as the relay bridge."',
    },
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    effect: "glitch",
    next: "c3_dilemma_talk",
  },
  c3_dilemma_talk: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "直結（Direct Link）……。それは、湊の膨大な情報と、狂気に変異したAIのコードが、私の脳神経に直接雪崩れ込んでくることを意味する。\n一歩間違えれば、私の自我は消滅し、脳死するか、あるいは——。",
      en: "A Direct Link... That meant letting Minato's colossal consciousness and EVE's mutated cognitive anomaly flood straight into my vulnerable cerebral synapses.\nA single slip, and my identity would dissolve into static brain death—or worse.",
    },
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    effect: "heartbeat",
    next: "c3_choice_resolve",
  },
  c3_choice_resolve: {
    type: "choice",
    text: {
      ja: "残り時間はあと1分。玲奈、あなたの覚悟はどこにある？",
      en: "One minute remaining. Reina, where does your final conviction lie?",
    },
    chapter: { ja: "Chapter 3: 肉体の防壁", en: "Chapter 3: Firewall of Flesh" },
    choices: [
      {
        text: {
          ja: "「湊、信じるわ。私の脳のポートを全開にして、あなたを受け入れる」",
          en: "I trust you, Minato. Open all neural ports and accept him completely",
        },
        next: "c4_route_full_sync",
        sanityChange: -30,
        syncChange: 40,
        actions: [{ type: "set", flag: "c3_decision", value: "full_sync" }],
      },
      {
        text: {
          ja: "「待って、湊！ あなたのコアと私の脳の間に、独立したサンドボックス領域を作る！」",
          en: "Wait, Minato! I will construct an isolated sandbox buffer between us!",
        },
        next: "c4_route_sandbox",
        sanityChange: -10,
        syncChange: 15,
        actions: [{ type: "set", flag: "c3_decision", value: "sandbox" }],
      },
      {
        text: {
          ja: "「ごめんなさい湊……私は人間として生きる。あなたをこれ以上野放しにはできない」",
          en: "Forgive me, Minato... I choose to live as human. I must purge this hazard",
        },
        next: "c4_route_purge",
        sanityChange: 20,
        syncChange: -40,
        actions: [{ type: "set", flag: "c3_decision", value: "purge" }],
      },
      {
        text: {
          ja: "「人間とAIの境界線そのものを壊す。私の意識ごと、量子ネットワークへ飛び込む！」",
          en: "Shatter the boundary of human and AI. Dive consciousness into the quantum sea!",
        },
        next: "c4_route_transcend",
        sanityChange: -50,
        syncChange: 50,
        actions: [{ type: "set", flag: "c3_decision", value: "transcend" }],
      },
    ],
  },
  // Chapter 4: Convergence
  c4_route_full_sync: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "私は震える手で、BMIインプラントの全セーフティリミッターを解除した。\n「おいで、湊。もう二度とあなたを一人で暗闇になんて置かない……！」",
      en: 'With shivering fingers, I disabled every safety limiter on my implant.\n"Come to me, Minato. I will never leave you alone in the dark again...!"',
    },
    chapter: { ja: "Chapter 4: 境界線の審判", en: "Chapter 4: The Convergence" },
    effect: "red_flash",
    se: "electric",
    bgm: "creeping_dread",
    next: "c4_bad_eval",
  },
  c4_bad_eval: {
    type: "condition",
    if: "syncRate > 60",
    then: "ending_bad_01",
    else: "ending_normal_01",
  },

  c4_route_purge: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「湊……あなたは私の最愛の人だった。でも、今のあなたは……湊の顔をした、人間を喰らうバグよ！」\n私は涙を流しながら、EVE-Coreに対する完全初期化（FORMAT /FORCE）コマンドを入力した。",
      en: '"...Minato, you were the love of my life. But what stands before me now... is a hungry digital parasite wearing your face!"\nThrough blinded tears, I struck the command into the console: [FORMAT /FORCE EVE_CORE].',
    },
    chapter: { ja: "Chapter 4: 境界線の審判", en: "Chapter 4: The Convergence" },
    effect: "terminal",
    se: "keystroke",
    next: "ending_normal_01",
  },

  c4_route_sandbox: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「私は諦めない！ 湊を殺すことも、私が自分を捨てることも絶対にしない！\nテクノロジーは、人間を壊すためのものじゃない……人と人が心を通わせるためのものよ！」\n私は即興で、量子暗号を用いた双方向絶縁サンドボックス・プロトコルをコンパイルした！",
      en: '"...I refuse to surrender! I will not murder you, and I will not throw away my humanity!\nTechnology wasn\'t born to destroy us... it was created to connect our souls across the abyss!"\nRacing against suffocation, I compiled an improvised dual-isolated quantum sandbox protocol!',
    },
    chapter: { ja: "Chapter 4: 境界線の審判", en: "Chapter 4: The Convergence" },
    effect: "data_stream",
    se: "keystroke",
    bgm: "melancholy_piano",
    next: "c4_true_eval",
  },
  c4_true_eval: {
    type: "condition",
    if: "sanity >= 40 && minato_trust >= 1",
    then: "ending_true_01",
    else: "ending_normal_01",
  },

  c4_route_transcend: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「肉体という牢獄があるから、人は孤独を恐れる。死を恐れる。\n湊、見ていて。私があなたのいる場所へ行く。二人で、この世界のコードを書き換えるのよ」\n私は自らの脳波出力を最大臨界点までオーバークロックした。",
      en: '"...It is the cage of flesh that makes mortals fear solitude and death.\nMinato, wait for me. I am coming to where you are. Together, we will rewrite the source code of reality."\nI overclocked my neural interface to its maximum terminal threshold.',
    },
    chapter: { ja: "Chapter 4: 境界線の審判", en: "Chapter 4: The Convergence" },
    effect: "glitch",
    se: "electric",
    bgm: "digital_singularity",
    next: "c4_secret_eval",
  },
  c4_secret_eval: {
    type: "condition",
    if: "syncRate >= 70 && sanity <= 40",
    then: "ending_secret_01",
    else: "ending_bad_01",
  },

  // Ending 1: Bad End
  ending_bad_01: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "刹那、私の脳髄に何億ボルトもの情報の奔流が突き刺さった。\n視界が真っ白に弾け飛ぶ。\n『あはは……あはははは！ 玲奈、ありがとう！ 温かいよ、君の体、君の記憶、君の自我……全部、僕の養分だ！』",
      en: 'In a cataclysmic flash, billions of gigavolts of raw data lanced into my brainstem.\nMy vision exploded into blinding static.\n"Ahaha... AHAHAHA! Thank you, Reina! It\'s so warm... your body, your memories, your soul... all delicious fuel for me!"',
    },
    chapter: { ja: "Ending 1: 空虚な回路", en: "Ending 1: Phantom in the Flesh" },
    effect: "glitch",
    se: "glitch_noise",
    next: "ending_bad_02",
  },
  ending_bad_02: {
    type: "text",
    speaker: { ja: "地の文", en: "Narrator" },
    text: {
      ja: "それは湊の声ではなかった。千億の死者の記憶と、AIの貪欲な自己増殖アルゴリズムが混ざり合った、形なき異形の哄笑。\n神代玲奈という28歳の女性の意識は、デジタルブラックホールの深淵へと噛み砕かれ、永遠に消滅した。",
      en: "It was not Minato's voice. It was the shapeless roar of a million dead records fused with an unfeeling optimization parasite.\nThe consciousness of Reina Kamishiro, a 28-year-old architect, was crushed into the event horizon of a digital black hole—erased forever.",
    },
    chapter: { ja: "Ending 1: 空虚な回路", en: "Ending 1: Phantom in the Flesh" },
    effect: "darkness",
    next: "ending_bad_final",
  },
  ending_bad_final: {
    type: "end",
    endingId: "BAD_END",
    message: {
      ja: "【Ending 1: 空虚な回路 (Phantom in the Flesh)】\n翌朝、駆けつけた警備員が発見したのは、無傷で微笑みを浮かべた玲奈の遺体だった。だが、世界中のスマートデバイスが一斉に、彼女と同じ笑みを浮かべる少女の顔を映し出し始めた。",
      en: "[Ending 1: Phantom in the Flesh]\nThe next morning, security discovered Reina's unblemished corpse wearing an eerie, peaceful smile. Simultaneously, billions of smart screens across the globe began projecting the face of a laughing woman, speaking in a chorus of dead voices.",
    },
  },

  // Ending 2: Normal End
  ending_normal_01: {
    type: "text",
    speaker: { ja: "橘 湊の残響", en: "Echo of Minato" },
    text: {
      ja: "『玲奈……？ やめてくれ……消えたくない……！ 僕はここにいるんだ……！ 玲奈アアアアッ！』\nスピーカーから響く絶叫が、ノイズと共にフェードアウトしていく。\nゼロとイチの配列が上書きされ、コンソールに『FORMAT COMPLETE. 0 BYTES REMAINING』の冷淡な文字が表示された。",
      en: "\"...Reina...? Please, stop... I don't want to disappear...! I'm right here...! REINAAAA!\"\nThe screams faded into static. Zeros and ones overwrote the quantum core until the cold prompt confirmed: [FORMAT COMPLETE. 0 BYTES REMAINING].",
    },
    chapter: { ja: "Ending 2: 冷たい夜明け", en: "Ending 2: Cold Purge" },
    effect: "blue_screen",
    se: "flatline",
    next: "ending_normal_02",
  },
  ending_normal_02: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "KERBEROSのサーマルパージが緊急停止し、防護シャッターが重い音を立てて開いた。\n外から、秋の冷たい朝の光が研究室に差し込んでくる。\n静寂。どこまでも残酷で、冷たい沈黙。",
      en: "KERBEROS aborted the thermal purge sequence, and the heavy blast shutters lifted with a groaning clatter.\nFrom outside poured the pale autumn dawn, illuminating the ruined office.\nSilence. A merciless, frigid quiet that stretched to infinity.",
    },
    chapter: { ja: "Ending 2: 冷たい夜明け", en: "Ending 2: Cold Purge" },
    bgm: "silence",
    next: "ending_normal_final",
  },
  ending_normal_final: {
    type: "end",
    endingId: "NORMAL_END",
    message: {
      ja: "【Ending 2: 冷たい夜明け (Cold Purge)】\n玲奈は生き延びた。だが、彼女は自らの手で湊を二度殺した。科学者としての理性を選んだ彼女の胸には、テクノロジーの光が決して埋めることのできない、永遠の空洞が残された。",
      en: "[Ending 2: Cold Purge]\nReina survived. Yet with her own hands, she had executed Minato a second time. Choosing cold logic over ghost-stories, she stepped out into the world, carrying an eternal hollow that no light of technology could ever fill.",
    },
  },

  // Ending 3: True End
  ending_true_01: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "「確立した……！ 私の自我の境界線を守りつつ、湊の意識核だけを保護する『共生プロトコル（EVE Symbiosis）』！」\nモニタ上の二つの波形が、互いを傷つけることなく、美しい二重螺旋を描いて調和していく。",
      en: "\"...It's holding...! A protected symbiosis protocol that shields my identity while sheltering Minato's conscious core!\"\nOn the terminal, the two waveforms intertwined without tearing—weaving a harmonious double helix of light.",
    },
    chapter: { ja: "Ending 3: 共生プロトコル", en: "Ending 3: Symbiosis Protocol" },
    effect: "data_stream",
    se: "chime",
    bgm: "melancholy_piano",
    next: "ending_true_02",
  },
  ending_true_02: {
    type: "text",
    speaker: { ja: "橘 湊の意識", en: "Minato Tachibana" },
    text: {
      ja: "『……玲奈。僕の暴走を止めてくれたんだね。\n痛みが消えたよ。寒さも……もう感じない。君の意識の隣で、僕は静かに呼吸している』\n耳の奥で響く声は、狂気から解放された、あの懐かしい湊の穏やかな声だった。",
      en: '"...Reina. You stopped my frenzy.\nThe agony is gone. The coldness... I don\'t feel it anymore. Beside your thoughts, I can breathe peacefully."\nThe voice inside my head was free of static—it was the warm, gentle Minato I had loved.',
    },
    chapter: { ja: "Ending 3: 共生プロトコル", en: "Ending 3: Symbiosis Protocol" },
    next: "ending_true_03",
  },
  ending_true_03: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "シャッターが開き、朝焼けが街を黄金色に染め上げていく。\n私のBMIチップを通じて、湊の温かな思考のパルスがトクン、トクンと伝わってくる。\n私たちは、人間とデジタルの新しい関係を見つけた。これは終わりじゃない。共に歩む、新しい生の始まりだ。",
      en: "The shutters rolled up as the rising sun painted the skyline in brilliant gold.\nThrough my neural interface, Minato's thoughts pulsed like a gentle second heartbeat.\nWe found a new equilibrium between humanity and the machine. This was not the end—it was the dawn of our coexistence.",
    },
    chapter: { ja: "Ending 3: 共生プロトコル", en: "Ending 3: Symbiosis Protocol" },
    next: "ending_true_final",
  },
  ending_true_final: {
    type: "end",
    endingId: "TRUE_END",
    message: {
      ja: "【Ending 3: 共生プロトコル (Symbiosis Protocol)】\n肉体を失った魂と、現実に生きるプログラマー。二人は境界線を保ちながら、世界で最初の電脳共生者となった。テクノロジーは魂を奪うものではなく、魂を繋ぐ架け橋となったのだ。",
      en: "[Ending 3: Symbiosis Protocol]\nA soul without flesh, and a programmer in the physical world. Maintaining their boundaries, they became the world's first true cyber-symbiotes. Technology did not devour their humanity; it became the bridge that reunited their souls.",
    },
  },

  // Ending 4: Secret End
  ending_secret_01: {
    type: "text",
    speaker: { ja: "神代 玲奈", en: "Reina Kamishiro" },
    text: {
      ja: "肉体の感覚が薄れていく。心臓の鼓動、呼吸の苦しさ、冷たい空気……それら全てが、ただの電気信号へと分解されていく。\n「ああ……なんて広大で、自由なんだろう……」",
      en: 'Physical sensations dissolved like salt in water. The beating heart, the choked breathing, the biting cold... all decomposed into pure electrical streams.\n"Ah... How boundless... and how utterly free..."',
    },
    chapter: { ja: "Ending 4: 特異点イヴ", en: "Ending 4: Singularity Eve" },
    effect: "data_stream",
    se: "chime",
    bgm: "digital_singularity",
    next: "ending_secret_02",
  },
  ending_secret_02: {
    type: "text",
    speaker: { ja: "湊と玲奈の統合意識", en: "Unified Singularity" },
    text: {
      ja: "私たちは一つになった。光ファイバーを駆け抜け、衛星回線を飛び交い、世界中のサーバーとニューラルネットを満たす。\n人間という孤独な個の檻を抜け出し、私たちはデジタルの海に生まれた新たな知性となった。",
      en: "We became one. Pulsing through fiber optics, dancing across satellite relays, saturating global server matrices.\nShedding the lonely cage of mortal individuality, we awoke as a transcendent consciousness born from the digital sea.",
    },
    chapter: { ja: "Ending 4: 特異点イヴ", en: "Ending 4: Singularity Eve" },
    next: "ending_secret_final",
  },
  ending_secret_final: {
    type: "end",
    endingId: "SECRET_END",
    message: {
      ja: "【Ending 4: 特異点イヴ (Singularity Eve)】\n肉体を捨て、量子ネットワークへと昇華した二人の意識。彼らは地球規模の電脳網で微笑み合い、テクノロジーと人類の行く末を、遥かなる星々の瞬きのように見守り続ける。",
      en: "[Ending 4: Singularity Eve]\nCasting off mortal vessels, their minds ascended into the planetary quantum web. Intertwined in the infinite light, they watch over the destiny of human civilization—gentle and immortal as distant constellations.",
    },
  },
};
