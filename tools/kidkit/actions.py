"""The action table: every shipped clip name -> a new animation + prop.

The 115 file names are the plugin's existing vocabulary (random playback, the right-click
menu, work-state cues, visiting), so replacing the footage keeps every feature working.
Each entry is (template, params, prop); prop is (shape, kwargs) or None.
"""
from props import bowl, plate  # noqa: F401  (documentation aid)

WATER = (120, 200, 240)
FOOD_WARM = (255, 186, 96)

# name -> (template, params, prop)
ACTIONS = {
    # ---- core / clicks ----
    '待机呼吸休闲.webm': ('idle', {}, None),
    '东张西望.webm': ('peek', {'cycles': 2.4}, None),
    '被鼠标拖拽悬空反馈.webm': ('floaty', {}, None),
    '点击回应-开心跃动.webm': ('bounce', {'cycles': 3}, None),
    '点击回应-害羞惊讶.webm': ('shy', {}, None),
    '点击回应-傲娇生气.webm': ('angry', {}, None),
    '点击回应-挠痒咯咯笑.webm': ('clap', {'cycles': 7}, None),
    '点击回应-元气挥手.webm': ('wave', {'cycles': 5}, None),

    # ---- 小动作 ----
    '悠闲哼歌.webm': ('sway', {'music': True}, None),
    '超大伸懒腰.webm': ('stretch', {}, None),
    '原地敲击桌面互动.webm': ('type', {'cycles': 9}, None),
    '原地重力下蹲压缩.webm': ('squat', {}, None),
    '哈欠连天.webm': ('yawn', {}, None),
    '原地小憩沉眠.webm': ('sleep', {}, None),
    '女仆屈膝礼仪.webm': ('curtsy', {'cycles': 1.2}, None),
    '被吓一跳.webm': ('shock', {}, None),
    '小幅度原地360度旋转展示.webm': ('spin', {'cycles': 1}, None),
    '偷吃零食被抓住.webm': ('eat', {'bites': 4}, ('bag', {'fill': (236, 186, 96)})),
    '用鲸鱼尾巴拍打地面.webm': ('sway', {'cycles': 2.2, 'amp': 1.4}, None),
    '打瞌睡被惊醒.webm': ('doze', {}, None),
    '照镜子.webm': ('peek', {'cycles': 1.6}, ('flat', {'fill': (206, 232, 248), 'mark': None})),
    '整体换装试色.webm': ('spin', {'cycles': 1.4}, None),
    '轻快记录.webm': ('type', {'cycles': 11}, ('tool', {'fill': (120, 140, 190), 'head': (250, 250, 250)})),
    '写代码.webm': ('type', {'cycles': 13}, None),
    '摇扇纳凉.webm': ('sway', {'cycles': 1.8}, ('fan', {'fill': (250, 226, 170)})),
    '晨间刷牙.webm': ('wipe', {'cycles': 3.5}, ('tool', {'fill': (120, 190, 230), 'head': (250, 250, 250)})),

    # ---- 玩耍 ----
    '原地专心玩魔方.webm': ('count', {'cycles': 3}, ('cube', {'fill': (96, 170, 240)})),
    '原地蹲下玩玩具汽车.webm': ('pat', {'cycles': 3}, ('box', {'fill': (232, 96, 96), 'ribbon': (250, 226, 140)})),
    '鲸鱼吐泡泡特效.webm': ('floaty', {}, ('cloud', {'fill': (214, 238, 250)})),
    '原地跳跃抓碎头顶物品.webm': ('catch', {'cycles': 3}, ('ball', {'fill': (250, 176, 96)})),
    '玩游戏气急败坏.webm': ('angry', {}, ('flat', {'fill': (60, 60, 72), 'mark': (120, 200, 240)})),
    '玩水枪.webm': ('throw', {'cycles': 2.2}, ('tool', {'fill': (110, 180, 235), 'head': (250, 120, 120)})),
    '小提琴演奏.webm': ('hold', {'mouth': 'smile', 'sparkle': 0.4}, ('tool', {'fill': (196, 140, 80), 'head': (250, 240, 220)})),
    '蓝鲸现世.webm': ('floaty', {}, ('ball', {'fill': (110, 170, 230)})),
    '优雅女仆舞.webm': ('dance', {'cycles': 3}, None),
    '轻快摇摆舞.webm': ('sway', {'cycles': 3.2, 'music': True}, None),
    '可爱宅舞.webm': ('dance', {'cycles': 4, 'music': True}, None),
    '吹气球.webm': ('blow', {'cycles': 1.6}, ('balloon', {'fill': (240, 96, 120)})),
    '动物环绕.webm': ('clap', {'cycles': 3}, ('critter', {'fill': (186, 146, 220)})),
    '放风筝.webm': ('peek', {'cycles': 1.4}, ('balloon', {'fill': (120, 190, 240)})),
    '拆礼物.webm': ('clap', {'cycles': 2.2}, ('box', {'fill': (240, 120, 140), 'ribbon': (255, 226, 120)})),
    '变鸽子.webm': ('clap', {'cycles': 3.5}, ('critter', {'fill': (248, 248, 252), 'ears': False})),
    '扑克魔术.webm': ('wave', {'cycles': 3}, ('flat', {'fill': (250, 246, 232), 'mark': (224, 60, 58)})),
    '抽陀螺.webm': ('count', {'cycles': 4}, ('ring', {'fill': (250, 176, 96)})),
    '吹笛子.webm': ('hold', {'mouth': 'o', 'sparkle': 0.0}, ('tool', {'fill': (230, 210, 160), 'head': (250, 250, 250)})),
    '蝴蝶蜜蜂环绕头顶开花.webm': ('wave', {'cycles': 2}, ('butterfly', {'fill': (250, 160, 200)})),
    '撸猫.webm': ('pat', {'cycles': 3}, ('critter', {'fill': (240, 186, 120)})),
    '凭空生花.webm': ('wave', {'cycles': 2.4}, ('plant', {'petal': (250, 150, 190)})),
    '骑木马.webm': ('bounce', {'cycles': 4, 'height': 0.55}, None),
    '三球抛接.webm': ('throw', {'cycles': 3}, ('ball', {'fill': (250, 150, 90)})),
    '踢毽子.webm': ('walk', {'cycles': 4}, ('ball', {'fill': (120, 200, 160), 'hi': (255, 255, 255, 120)})),
    '下五子棋.webm': ('count', {'cycles': 2.4}, ('flat', {'fill': (246, 232, 190), 'mark': (60, 50, 46)})),
    '荡秋千.webm': ('floaty', {}, None),

    # ---- 吃什么 ----
    '吃白饭.webm': ('eat', {'bites': 5}, ('bowl', {'food': (252, 250, 246)})),
    '大口吃零食.webm': ('eat', {'bites': 6}, ('bag', {'fill': (236, 156, 96)})),
    '吃Token.webm': ('eat', {'bites': 5}, ('flat', {'fill': (250, 214, 110), 'mark': (120, 88, 60)})),
    '吃早餐.webm': ('eat', {'bites': 4}, ('plate', {'top': (250, 200, 110)})),
    '吃午餐.webm': ('eat', {'bites': 5}, ('plate', {'top': (240, 150, 110)})),
    '吃晚餐.webm': ('eat', {'bites': 5}, ('plate', {'top': (200, 170, 240)})),
    '吃冰淇淋融化.webm': ('eat', {'bites': 4}, ('cone', {'scoop': (250, 160, 190)})),
    '吃大闸蟹.webm': ('eat', {'bites': 4}, ('ball', {'fill': (226, 96, 76), 'hi': (250, 200, 170, 160)})),
    '吃糖葫芦.webm': ('eat', {'bites': 4}, ('stick', {'fill': (232, 76, 66)})),
    '吃长寿面.webm': ('eat', {'bites': 6}, ('bowl', {'food': (250, 226, 160)})),
    '吃西瓜.webm': ('eat', {'bites': 6}, ('slice', {})),
    '涮火锅.webm': ('eat', {'bites': 6}, ('bowl', {'fill': (226, 96, 96), 'food': (250, 180, 120)})),
    '吃饭团.webm': ('eat', {'bites': 5}, ('ball', {'fill': (250, 248, 240), 'hi': (60, 60, 60, 120)})),

    # ---- 时节 ----
    '被落叶淹没.webm': ('shock', {}, ('plant', {'petal': (240, 160, 80), 'stem': (170, 120, 70)})),
    '中秋赏月吃月饼.webm': ('eat', {'bites': 4}, ('ring', {'fill': (236, 176, 100)})),
    '堆雪人.webm': ('pat', {'cycles': 2.6}, ('critter', {'fill': (250, 250, 252)})),
    '放烟花.webm': ('bounce', {'cycles': 2}, None),
    '吃粽子.webm': ('eat', {'bites': 4}, ('cone', {'fill': (150, 190, 120), 'scoop': (248, 244, 226)})),
    '吃年糕.webm': ('eat', {'bites': 5}, ('flat', {'fill': (250, 244, 226), 'mark': (236, 150, 120)})),
    '吃青团.webm': ('eat', {'bites': 5}, ('ball', {'fill': (140, 200, 130)})),
    '吃腊八粥.webm': ('drink', {'cycles': 3}, ('bowl', {'food': (206, 156, 110)})),
    '吃重阳糕.webm': ('eat', {'bites': 4}, ('cube', {'fill': (246, 200, 140), 'top': (252, 226, 180), 'side': (226, 172, 116)})),
    '收红包.webm': ('clap', {'cycles': 2.4}, ('flat', {'fill': (236, 84, 74), 'mark': (255, 216, 106)})),
    '写福字.webm': ('type', {'cycles': 5}, ('tool', {'fill': (110, 90, 80), 'head': (60, 50, 46)})),
    '穿针乞巧.webm': ('count', {'cycles': 3}, ('tool', {'fill': (190, 200, 215), 'head': (250, 250, 250)})),
    '舞狮头.webm': ('dance', {'cycles': 3.4}, ('critter', {'fill': (240, 150, 70)})),
    '讨糖南瓜灯.webm': ('pat', {'cycles': 2.2}, ('ball', {'fill': (246, 150, 60)})),
    '插茱萸赏菊.webm': ('hold', {'mouth': 'smile'}, ('plant', {'petal': (250, 210, 96)})),
    '放河灯.webm': ('hold', {'sparkle': 0.5}, ('cone', {'fill': (250, 226, 160), 'scoop': (255, 200, 120)})),
    '萌化小幽灵.webm': ('floaty', {}, ('critter', {'fill': (248, 248, 252), 'ears': False})),
    '装点圣诞树.webm': ('clap', {'cycles': 2}, ('plant', {'petal': (110, 190, 120), 'stem': (140, 100, 70)})),
    '放孔明灯.webm': ('floaty', {}, ('ball', {'fill': (250, 210, 130)})),
    '吃汤圆.webm': ('eat', {'bites': 5}, ('bowl', {'food': (252, 250, 246)})),
    '吃饺子.webm': ('eat', {'bites': 5}, ('flat', {'fill': (250, 240, 214), 'mark': (236, 150, 120)})),

    # ---- 文字 / 碎碎念 ----
    '是啊，吃什么.webm': ('think', {}, None),
    '深度思考碎碎念.webm': ('think', {}, None),
    '碎碎念-发呆碎碎念.webm': ('idle', {'cycles': 0.9}, None),
    '碎碎念-对屏碎碎念.webm': ('type', {'cycles': 7}, None),
    '碎碎念-擦桌碎碎念.webm': ('wipe', {'cycles': 2.6}, ('tool', {'fill': (200, 210, 225), 'head': (250, 250, 250)})),

    # ---- 睡觉（分三段：入睡 / 循环 / 醒来）----
    '睡觉-开始.webm': ('settle', {}, None),
    '睡觉-循环.webm': ('sleep', {}, None),
    '睡觉-起来.webm': ('stretch', {}, None),

    # ---- 工作状态 ----
    '工作状态-思考冒泡.webm': ('think', {}, ('cloud', {'fill': (226, 238, 250)})),
    '工作状态-忙碌点按.webm': ('type', {'cycles': 14}, None),
    '工作状态-清点归档.webm': ('count', {'cycles': 3.4}, ('flat', {'fill': (250, 246, 230), 'mark': (120, 160, 220)})),
    '工作状态-原地踱步张望.webm': ('walk', {'cycles': 5}, None),
    '工作状态-雀跃庆祝.webm': ('bounce', {'cycles': 4}, None),
    '工作状态-垂头叹气冒汗.webm': ('shy', {}, None),

    # ---- 余额 ----
    '余额-钱袋满溢.webm': ('hold', {'sparkle': 0.7, 'mouth': 'grin'}, ('bag', {'fill': (246, 196, 96)})),
    '余额-金袋叮当.webm': ('clap', {'cycles': 3}, ('bag', {'fill': (250, 210, 110)})),
    '余额-钱袋如常.webm': ('hold', {}, ('bag', {'fill': (236, 186, 96)})),
    '余额-数金皱眉.webm': ('count', {'cycles': 2.6}, ('bag', {'fill': (236, 186, 96)})),
    '余额-袋空如洗.webm': ('shy', {}, ('bag', {'fill': (214, 200, 180)})),
    '余额-分文不剩.webm': ('angry', {}, ('bag', {'fill': (200, 190, 176)})),

    # ---- 移动 / 其它 ----
    '侧身急躁跑.webm': ('run', {'cycles': 12}, None),
    '原地左转奔跑.webm': ('run', {'cycles': 11}, None),
    '开心小跑.webm': ('run', {'cycles': 9}, None),
    '原地漂浮踏步.webm': ('floaty', {}, None),
    '期待开饭.webm': ('clap', {'cycles': 4}, ('bowl', {'food': (250, 200, 120)})),
    '吃饭·碗饭.webm': ('eat', {'bites': 5}, ('bowl', {'food': (252, 250, 246)})),
    '碰撞回应-眩晕扶额.webm': ('shock', {}, None),
    '螃蟹走路.webm': ('walk', {'cycles': 7}, None),
}
