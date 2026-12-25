export type MascotSubtitleLang = 'zh' | 'en' | 'both';

export interface MascotDialogueLine {
  id: string;
  title: string;
  category: 'lobby' | 'combat';
  zh: string;
  en: string;
}

export const MARSHA_DIALOGUES: MascotDialogueLine[] = [
  {
    "id": "play_hero3127_mainvoc_1",
    "title": "初遇",
    "category": "lobby",
    "zh": "一只神奇的箱子，一个热闹而温暖的地方，而你曾经提着它穿行于战火之中，这不禁让我感到奇妙。",
    "en": "This Suitcase of yours ... You carried it through the fires of war, yet inside it is a place of joy and comfort. That fact alone fills me with wonder."
  },
  {
    "id": "play_hero3127_mainvoc_5",
    "title": "问候",
    "category": "lobby",
    "zh": "我喜欢你推门前轻缓而自如的脚步。病房外的脚步声是一种象征——沉重而急切的脚步声，往往意味着担架上迫近的死亡。",
    "en": "Your poised, gentle footsteps are music to my ears. As a medic, you know what footsteps can signify— when they come fast and heavy, they often carry death on a stretcher."
  },
  {
    "id": "play_hero3127_mainvoc_2",
    "title": "箱中气候",
    "category": "lobby",
    "zh": "雨滴敲打盔甲的声音让我想起年幼时的修行。司铎常在背诵十三遍祷文时用长着茧的指节轻轻敲打我的肩甲，以此来提醒年幼的我们：成为骑士意味着“不可松懈”。",
    "en": "Raindrops falling on my armor remind me of my training. The prioress would tap our pauldrons with her spindly fingers and say, „Ritter zu sein heißt, jederzeit standhaft und pflichtbewusst zu bleiben.\""
  },
  {
    "id": "play_hero3127_mainvoc_3",
    "title": "致未来",
    "category": "lobby",
    "zh": "若是骑士团能够与基金会救援体系协力合作，我愿成为双方沟通的桥梁。或许届时，人们谈论骑士，不单是“荣誉与剑柄”，还有“守护与援手”。",
    "en": "I wonder if the Foundation's search-and-rescue teams might collaborate with the Order I once served. I'd be happy to act as a bridge between them. I should like that more people come to appreciate true knighthood. That we help and protect far more than we fight and kill."
  },
  {
    "id": "play_hero3127_mainvoc_4",
    "title": "孑立",
    "category": "lobby",
    "zh": "骑士训练让我习惯于寂静，也习惯于感受时间的流逝。对于追求平静的内心而言，缄默并非消磨，而是必要的修整。",
    "en": "Thanks to my training, I've learned to embrace silence and appreciate the slow passage of time. And no, it's not wasted; quiet contemplation is a necessary step toward gaining peace of mind."
  },
  {
    "id": "play_hero3127_mainvoc_6",
    "title": "朝晨",
    "category": "lobby",
    "zh": "我想，有一些户外活动适合这样惬意的早晨——狩猎、驯鹰、马术，或是驯养那些野生的魔精。你愿意一同前往吗？不必惊讶，除了基本的军事训练外，骑士教育中同样包含了此类消遣活动。",
    "en": "A pleasant morning like this is perfect for outdoor activities. Would you care to join me for some falconry or horseback riding? Maybe we could have some fun training critters together? Oh, no need for surprise— I do have a life outside of the demands of knightly discipline."
  },
  {
    "id": "play_hero3127_mainvoc_7",
    "title": "信任-朝晨",
    "category": "lobby",
    "zh": "通常来讲，早祷会在夏季凌晨四点进行，而冬季则在清晨六点四十五分。当然，如果你想体验一次，我可以试着晚一点儿再叫醒你……",
    "en": "Back at the monastery, matins were usually held at 4:00 in summer and 6:45 in winter. But if you'd like to try it, I would be happy to wake you a little later than that."
  },
  {
    "id": "play_hero3127_mainvoc_8",
    "title": "夜暮",
    "category": "lobby",
    "zh": "战士的哭泣、伤患的呻吟，以及令人警惕的风声，总让我难以入眠。那时，我喜欢观察篝火里跳跃的火苗，想象它们是具有生命的小东西……",
    "en": "The cries of soldiers, the moans of the wounded, and the restless wind—they kept me awake at night. Sometimes just to pass the time in those sleepless nights, I would watch the flickering flames of my campfire and imagine them as tiny dancing creatures ..."
  },
  {
    "id": "play_hero3127_mainvoc_9",
    "title": "信任-夜暮",
    "category": "lobby",
    "zh": "……夜晚是释放“感受”的好时间。被神秘术封藏的痛苦攀上脖颈，令我难以呼吸。我必须咬紧牙关，抵御撕裂般的痉挛，直到一切开始安静下来。那好似一场赦免。",
    "en": "... The night is the best time to release any pent-up emotions— the pain I seal with my arcane skill can be almost suffocating at first but it fades with time ... I can see why you might think it's a punishment, but I see it as a pardon."
  },
  {
    "id": "play_hero3127_mainvoc_10",
    "title": "帽檐与发鬓",
    "category": "lobby",
    "zh": "你对我的头盔感兴趣？——是的，它是一顶货真价实的“线列步兵头盔”，只是外表蒙上了棉罩，这样不容易在日光下暴露自身，你可以摸摸看。",
    "en": "Are you curious about my headgear? It's an authentic line infantry helmet, fitted with a padded cloth to make it less conspicuous in daylight. Go on, you can touch it if you like."
  },
  {
    "id": "play_hero3127_mainvoc_11",
    "title": "袖与手",
    "category": "lobby",
    "zh": "离开骑士团后，我用这双手拯救了许多生命，也比以往更加理解了自我——比起修士所求的“言道”，我更看重“亲行”。",
    "en": "It was only after I stopped serving my Order and began to focus on saving lives that I came to a deeper understanding of myself— I still value the principles upheld by my brothers and sisters, but I've found I prefer more practical results."
  },
  {
    "id": "play_hero3127_mainvoc_12",
    "title": "衣着与身形",
    "category": "lobby",
    "zh": "我喜欢这身医护服饰的颜色。那些需要我的人可以隔着遥远的战线看见我，凭着生的意志找到我。至于敌人……别担心，我能保护好自己。",
    "en": "The color scheme of this medical uniform is excellent— any wounded on the battlefield can easily spot me from a distance. As for the enemy ... don't worry, I can take care of myself."
  },
  {
    "id": "play_hero3127_mainvoc_13",
    "title": "嗜好",
    "category": "lobby",
    "zh": "我最近在读《飞行扫帚操作手册》——虽然红弩箭中尉说它是本“婴儿床安全指南”。我羡慕能从高处俯瞰大地的飞行女巫们，也许有一天，我会向她提出试乘飞行器的请求呢？",
    "en": "I've been reading the Flying Broomstick Manual, Lieutenant Lilya calls it the \"Safety Guide for Babies 101.\" Ah, I envy those flying witches soaring into the sky. I should ask her to let me give it a test flight one day."
  },
  {
    "id": "play_hero3127_mainvoc_14",
    "title": "赞赏",
    "category": "lobby",
    "zh": "说来奇怪，每当我走进这间会客室，看到你冷静而面无表情地坐在那儿时，我感受到的并非冷漠，而是一种可靠的热忱，一种令情绪平复的感染力。我不知道如何表达……也许我所感受到的，是藏在你内心的东西？",
    "en": "I'm not sure how to put it, but whenever I see you with that expressionless face, I don't feel coldness. I feel a warmth—a presence that soothes and steadies those around you. Could it be something hidden inside you?"
  },
  {
    "id": "play_hero3127_mainvoc_15",
    "title": "亲昵",
    "category": "lobby",
    "zh": "你曾遭受过什么难以忍受的疼痛吗？我知道你不会让我拿走全部，但至少我们可以一同承担。",
    "en": "You've endured unbearable pain, haven't you? I know you prefer to keep it to yourself, but know that I'm always here. I will share your burden."
  },
  {
    "id": "play_hero3127_mainvoc_16",
    "title": "闲谈Ⅰ",
    "category": "lobby",
    "zh": "早上，我在屋舍外偶然遇见了玛丽，她询问我是否愿意给予她马术指点，作为交换，她愿意教我如何用火枪。你知道总部近旁的山麓，有哪些适合学习射击的地方吗？",
    "en": "I ran into Marie outside the dormitory this morning. She asked if I could give her a riding lesson, and in return, she'd help me practice with a rifle. Are there any foothills nearby that would be ideal for target shooting?"
  },
  {
    "id": "play_hero3127_mainvoc_17",
    "title": "闲谈Ⅱ",
    "category": "lobby",
    "zh": "“骑兵”是一个漂亮的词汇，它象征着旗帜、马蹄、铁器的光芒。然而，在战争里，它只是一名死去的士兵与一匹倒下的战马。我喜欢“骑兵”，但我并不希望它在战争的历史中延续。",
    "en": "As much as I cherish the elan of \"kavallerie\"—the banners, hoofbeats, and gleaming iron—I wouldn't dare to wish for its return. Nowadays, there is nothing illustrious about the charge of a knight. All that is left is a dead soldier and a fallen warhorse."
  },
  {
    "id": "play_hero3127_mainvoc_18",
    "title": "独白",
    "category": "lobby",
    "zh": "我曾在战斗中过分鲁莽，就此而言，身为骑士的我，挽救的第一条生命是我自己。生还之后，战场反而让我更深地理解了骑士精神——只有活下去，才能帮助更多的人。",
    "en": "I was once quite reckless on the battlefield, if you can believe it. Far from saving anyone, I barely survived. But that experience taught me something valuable indeed—that only by staying alive can I truly help others."
  },
  {
    "id": "play_hero3127_fightingvoc_34",
    "title": "洞悉",
    "category": "lobby",
    "zh": "我曾立誓庇护弱者，也曾立誓勇于反抗，二者都使我心生挥剑的勇气。",
    "en": "I swore to defend the weak and oppose the wicked—I draw my courage from those words."
  },
  {
    "id": "play_hero3127_fightingvoc_33",
    "title": "洞悉之底",
    "category": "lobby",
    "zh": "这份由内向外的喜悦……令我不禁想将它“珍藏”起来。",
    "en": "This joy wells up from the bottom of my heart ... I want to preserve it and savor it again."
  },
  {
    "id": "play_hero3127_fightingvoc_19",
    "title": "入队",
    "category": "combat",
    "zh": "我会前往最需要我的地方。",
    "en": "I go wherever I am needed."
  },
  {
    "id": "play_hero3127_fightingvoc_20",
    "title": "战前",
    "category": "combat",
    "zh": "不辱使命。",
    "en": "Ich werde meine Pflicht erfüllen."
  },
  {
    "id": "play_hero3127_fightingvoc_21",
    "title": "择选咒语Ⅰ",
    "category": "combat",
    "zh": "克制力度，也是一种修行。",
    "en": "Restraint is part of the training."
  },
  {
    "id": "play_hero3127_fightingvoc_22",
    "title": "择选咒语Ⅱ",
    "category": "combat",
    "zh": "将疼痛交予我。",
    "en": "Let me handle the pain."
  },
  {
    "id": "play_hero3127_fightingvoc_23",
    "title": "择选高阶咒语",
    "category": "combat",
    "zh": "誓言又一次于耳边响起。",
    "en": "Mein Eid hallt bis heute nach."
  },
  {
    "id": "play_hero3127_fightingvoc_24",
    "title": "择选至终的仪式",
    "category": "combat",
    "zh": "我曾立下守护的誓词。",
    "en": "Ich schwor, zu beschützen und zu helfen."
  },
  {
    "id": "play_hero3127_fightingvoc_25",
    "title": "释放神秘术Ⅰ",
    "category": "combat",
    "zh": "必要的反击。",
    "en": "A necessary counterattack."
  },
  {
    "id": "play_hero3127_fightingvoc_26",
    "title": "释放神秘术Ⅰ",
    "category": "combat",
    "zh": "请停止暴行。",
    "en": "Please, stop this violence."
  },
  {
    "id": "play_hero3127_fightingvoc_27",
    "title": "释放神秘术Ⅱ",
    "category": "combat",
    "zh": "恪守隐忍之美德。",
    "en": "There is strength in restraint."
  },
  {
    "id": "play_hero3127_fightingvoc_28",
    "title": "释放神秘术Ⅱ",
    "category": "combat",
    "zh": "神圣的使命。",
    "en": "A sacred charge."
  },
  {
    "id": "play_hero3127_fightingvoc_29",
    "title": "召唤至终的仪式",
    "category": "combat",
    "zh": "我会铭记你们的名字。",
    "en": "I will remember your names."
  },
  {
    "id": "play_hero3127_fightingvoc_30",
    "title": "受敌Ⅰ",
    "category": "combat",
    "zh": "嗯……",
    "en": "Ugh ..."
  },
  {
    "id": "play_hero3127_fightingvoc_31",
    "title": "受敌Ⅱ",
    "category": "combat",
    "zh": "我与疼痛共处已久。",
    "en": "I'm no stranger to pain."
  },
  {
    "id": "play_hero3127_fightingvoc_32",
    "title": "战斗胜利",
    "category": "combat",
    "zh": "如果有人不幸负伤，请及时告知我。",
    "en": "Are there any injuries? Just give me a shout, I'm here to help."
  }
];

export const MARSHA_LOBBY_DIALOGUES: MascotDialogueLine[] = MARSHA_DIALOGUES.filter(
  (item) => item.category === 'lobby'
);
