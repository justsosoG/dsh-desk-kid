/** Feeding, gifts and rock-paper-scissors catalogues shared by host logic and tests. */

export const FOODS = {
  fish: { label: '小鱼干', emoji: '🐟', anim: '大口吃零食.webm', text: '小鱼干真香！', affection: 2 },
  rice: { label: '白米饭', emoji: '🍚', anim: '吃白饭.webm', text: '啊呜啊呜，白饭最好吃～', affection: 1 },
  hotpot: { label: '火锅', emoji: '🍲', anim: '涮火锅.webm', text: '呼呼～火锅好烫好香！', affection: 3 },
  crab: { label: '大闸蟹', emoji: '🦀', anim: '吃大闸蟹.webm', text: '大闸蟹！今天有口福啦～', affection: 3 },
  icecream: { label: '冰淇淋', emoji: '🍦', anim: '吃冰淇淋融化.webm', text: '冰冰凉凉，甜甜的～', affection: 2 },
  candied: { label: '糖葫芦', emoji: '🍡', anim: '吃糖葫芦.webm', text: '酸酸甜甜的糖葫芦！', affection: 2 },
  watermelon: { label: '西瓜', emoji: '🍉', anim: '吃西瓜.webm', text: '夏天就要吃西瓜～', affection: 2 },
  noodles: { label: '长寿面', emoji: '🍜', anim: '吃长寿面.webm', text: '吸溜～长寿面真香！', affection: 2 },
};

export const GIFTS = {
  tea: { label: '奶茶', emoji: '🧋', text: '请你喝杯奶茶，上班辛苦啦～' },
  fish: { label: '小鱼干', emoji: '🐟', text: '分你一条珍藏的小鱼干！' },
  flower: { label: '小红花', emoji: '🌸', text: '送你一朵小红花，今天也超棒！' },
  grill: { label: '烤鱼', emoji: '🍢', text: '给你带了香喷喷的烤鱼～' },
  cheer: { label: '夸夸', emoji: '✨', text: '你今天辛苦啦，真厉害！' },
};

export const GAME_MOVES = {
  rock: { label: '石头', emoji: '✊', beats: 'scissors' },
  scissors: { label: '剪刀', emoji: '✌️', beats: 'paper' },
  paper: { label: '布', emoji: '✋', beats: 'rock' },
};

/** Result for `a` playing `moveA` against `moveB`: 'win' | 'lose' | 'draw'. */
export function judgeGame(moveA, moveB) {
  if (moveA === moveB) return 'draw';
  return GAME_MOVES[moveA].beats === moveB ? 'win' : 'lose';
}
