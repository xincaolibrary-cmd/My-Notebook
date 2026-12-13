// Emoji and icon picker.

import { h } from './util.js';
import { icon, INSERTABLE_ICONS } from './icons.js';

const DATA = {
  'Smileys': '😀 grinning smile happy|😃 smiley happy|😄 smile happy joy|😁 grin|😆 laughing|😅 sweat smile relief|🤣 rofl laughing|😂 joy tears laugh|🙂 slight smile|😉 wink|😊 blush happy|😇 innocent angel|🥰 love hearts|😍 heart eyes love|🤩 star struck|😘 kiss|😋 yum tasty|😛 tongue|😜 wink tongue crazy|🤪 zany crazy|🤗 hug|🤔 thinking|🤨 raised eyebrow|😐 neutral|😑 expressionless|😶 no mouth|🙄 eye roll|😏 smirk|😬 grimace|😌 relieved|😔 pensive sad|😪 sleepy|😴 sleeping|😷 mask sick|🤒 thermometer sick ill|🤕 injured bandage|🤢 nauseated|🤧 sneeze cold|🥵 hot|🥶 cold freezing|😵 dizzy|🤯 mind blown|🥳 party celebrate|😎 cool sunglasses|🤓 nerd|🧐 monocle|😕 confused|😟 worried|🙁 frown|😮 open mouth surprised|😲 astonished|😳 flushed|🥺 pleading|😢 cry sad|😭 sob crying|😱 scream fear|😖 confounded|😣 persevere|😞 disappointed|😓 sweat|😩 weary|😫 tired|😤 triumph huff|😡 angry rage|😠 angry|🤬 swearing|😈 devil|💀 skull|💩 poop|🤡 clown|👻 ghost|👽 alien|🤖 robot|❤️ red heart love|🧡 orange heart|💛 yellow heart|💚 green heart|💙 blue heart|💜 purple heart|🖤 black heart|🤍 white heart|💔 broken heart|💕 two hearts|💯 hundred|💥 boom collision|💫 dizzy star|💦 sweat drops|💤 zzz sleep|💬 speech bubble|💭 thought',
  'People': '👋 wave hello|🤚 raised back hand|✋ raised hand stop|👌 ok|✌️ victory peace|🤞 fingers crossed luck|🤟 love you|🤘 rock|🤙 call me|👈 point left|👉 point right|👆 point up|👇 point down|☝️ index up|👍 thumbs up like yes|👎 thumbs down no|✊ fist|👊 punch|👏 clap applause|🙌 raise hands celebrate|👐 open hands|🤲 palms|🤝 handshake deal|🙏 pray thanks please|✍️ writing|💪 muscle strong|🧠 brain|👀 eyes look|👁️ eye|👶 baby|🧒 child|👦 boy|👧 girl|🧑 person|👨 man|👩 woman|🧓 older person|👴 old man|👵 old woman|👨‍⚕️ doctor man|👩‍⚕️ doctor woman|👨‍🏫 teacher|👩‍💻 technologist computer|👷 construction worker|👮 police|🕵️ detective|🧑‍🍳 cook chef|🙋 raising hand|🙆 ok gesture|🙅 no gesture|🤷 shrug|🤦 facepalm|🏃 running|🚶 walking|💃 dancing|🧘 yoga meditation|👪 family|👫 couple',
  'Nature': '🐶 dog|🐱 cat|🐭 mouse|🐹 hamster|🐰 rabbit|🦊 fox|🐻 bear|🐼 panda|🐨 koala|🐯 tiger|🦁 lion|🐮 cow|🐷 pig|🐸 frog|🐵 monkey|🐔 chicken|🐧 penguin|🐦 bird|🦆 duck|🦅 eagle|🦉 owl|🐴 horse|🦄 unicorn|🐝 bee|🦋 butterfly|🐌 snail|🐞 ladybug|🐢 turtle|🐍 snake|🦎 lizard|🐙 octopus|🐬 dolphin|🐳 whale|🦈 shark|🐟 fish|🦘 kangaroo|🌵 cactus|🎄 christmas tree|🌲 evergreen tree|🌳 tree|🌴 palm tree|🌱 seedling plant|🌿 herb|🍀 four leaf clover luck|🍁 maple leaf|🍂 fallen leaves autumn|🌷 tulip|🌹 rose|🌻 sunflower|🌸 cherry blossom|💐 bouquet flowers|🌞 sun face|⭐ star|🌟 glowing star|✨ sparkles|⚡ lightning|🔥 fire|🌈 rainbow|☀️ sun|⛅ cloud sun|☁️ cloud|🌧️ rain|⛈️ storm|❄️ snowflake|☃️ snowman|💧 droplet water|🌊 wave ocean|🌍 globe earth world',
  'Food': '🍎 apple|🍐 pear|🍊 orange|🍋 lemon|🍌 banana|🍉 watermelon|🍇 grapes|🍓 strawberry|🫐 blueberries|🍒 cherries|🍑 peach|🥭 mango|🍍 pineapple|🥥 coconut|🥝 kiwi|🍅 tomato|🥑 avocado|🥦 broccoli|🥕 carrot|🌽 corn|🌶️ chili pepper|🥔 potato|🍞 bread|🥐 croissant|🧀 cheese|🥚 egg|🍳 cooking egg|🥓 bacon|🥩 steak meat|🍗 chicken leg|🍔 burger|🍟 fries|🍕 pizza|🌭 hot dog|🥪 sandwich|🌮 taco|🥗 salad|🍝 spaghetti pasta|🍜 noodles ramen|🍲 stew pot|🍛 curry|🍣 sushi|🍱 bento|🥟 dumpling|🍤 shrimp|🍚 rice|🍦 ice cream|🍩 donut|🍪 cookie|🎂 birthday cake|🍰 cake|🧁 cupcake|🍫 chocolate|🍬 candy|🍯 honey|🍼 baby bottle milk|☕ coffee|🍵 tea|🧃 juice|🥤 drink|🍺 beer|🍷 wine|🥂 cheers|🍸 cocktail|🍽️ plate dinner|🥢 chopsticks',
  'Travel': '🚗 car|🚕 taxi|🚌 bus|🚑 ambulance|🚒 fire engine|🚓 police car|🚚 truck|🚲 bicycle|🛵 scooter|🏍️ motorcycle|🚆 train|🚇 metro subway|🚊 tram|✈️ airplane flight|🛫 departure|🛬 arrival|🚁 helicopter|🚀 rocket|⛵ sailboat|🚢 ship|⚓ anchor|⛽ fuel petrol|🚦 traffic light|🗺️ map|🧭 compass|🏔️ mountain snow|⛰️ mountain|🏕️ camping|🏖️ beach|🏝️ island|🏠 house home|🏡 home garden|🏢 office building|🏥 hospital|🏦 bank|🏨 hotel|🏫 school|🏪 store shop|🏛️ classical building|⛪ church|🕌 mosque|🏰 castle|🗼 tower|🌉 bridge|🎡 ferris wheel|🌃 night city|🌅 sunrise|🧳 luggage|🛂 passport',
  'Activities': '⚽ soccer football|🏀 basketball|🏈 american football|⚾ baseball|🎾 tennis|🏐 volleyball|🏉 rugby|🎱 pool billiards|🏓 ping pong|🏸 badminton|⛳ golf|🎣 fishing|🥊 boxing|🛹 skateboard|🎿 ski|🏋️ weight lifting gym|🚴 cycling|🏊 swimming|🏄 surfing|🧗 climbing|🏆 trophy win|🥇 gold medal first|🥈 silver medal|🥉 bronze medal|🏅 medal|🎗️ ribbon|🎫 ticket|🎭 theatre|🎨 art palette|🎬 movie clapper|🎤 microphone sing|🎧 headphones|🎼 music score|🎹 piano|🥁 drum|🎸 guitar|🎻 violin|🎲 dice game|♟️ chess|🎯 target goal|🎳 bowling|🎮 video game|🧩 puzzle|🎉 party popper celebrate|🎊 confetti|🎈 balloon|🎁 gift present|🎀 ribbon bow|🎃 pumpkin halloween|🎆 fireworks',
  'Objects': '⌚ watch|📱 phone mobile|💻 laptop computer|⌨️ keyboard|🖥️ desktop|🖨️ printer|🖱️ mouse computer|💾 floppy save|📷 camera|📹 video camera|📺 tv|📻 radio|☎️ telephone|🔋 battery|🔌 plug|💡 light bulb idea|🔦 flashlight|🕯️ candle|🛒 shopping cart|💰 money bag|💵 dollar banknote|💳 credit card|🧾 receipt|💎 gem diamond|⚖️ scales balance|🔧 wrench tool|🔨 hammer|🛠️ tools|⚙️ gear settings|🧰 toolbox|🔬 microscope|🔭 telescope|💊 pill medicine|💉 syringe vaccine|🩺 stethoscope|🩹 bandage|🧪 test tube|🧬 dna|🧹 broom|🛏️ bed|🛋️ couch|🚪 door|🔑 key|🔒 lock|🔓 unlock|📦 package box|📫 mailbox|✉️ envelope|📧 email|📝 memo note|✏️ pencil|🖊️ pen|📌 pushpin|📍 round pin location|📎 paperclip|✂️ scissors|📏 ruler|📁 folder|📂 open folder|📅 calendar date|📆 tear-off calendar|🗓️ spiral calendar|📈 chart up increasing|📉 chart down decreasing|📊 bar chart|📋 clipboard|📓 notebook|📕 closed book|📖 open book read|📚 books|🔖 bookmark|🏷️ label tag|🗑️ wastebasket trash|🔔 bell notification|📣 megaphone|⏰ alarm clock|⏳ hourglass|⏱️ stopwatch|🌡️ thermometer',
  'Symbols': '✅ check done yes|☑️ ballot check|✔️ check mark|❌ cross no wrong|➕ plus add|➖ minus|➗ divide|✖️ multiply|❓ question|❗ exclamation important|‼️ double exclamation|⚠️ warning caution|🚫 prohibited no|⛔ no entry|🛑 stop sign|🔴 red circle|🟠 orange circle|🟡 yellow circle|🟢 green circle|🔵 blue circle|🟣 purple circle|⚫ black circle|⚪ white circle|🟥 red square|🟧 orange square|🟨 yellow square|🟩 green square|🟦 blue square|🟪 purple square|🔶 orange diamond|🔷 blue diamond|🔺 red triangle up|🔻 red triangle down|➡️ right arrow|⬅️ left arrow|⬆️ up arrow|⬇️ down arrow|↗️ up right arrow|↘️ down right arrow|↩️ return arrow|🔄 repeat refresh|🔁 repeat|▶️ play|⏸️ pause|⏹️ stop|ℹ️ information info|🆕 new|🆗 ok button|🆓 free|🔝 top|🔜 soon|♻️ recycle|✳️ asterisk|©️ copyright|®️ registered|™️ trademark|#️⃣ hash number|💲 dollar sign|⚕️ medical symbol|☮️ peace|☯️ yin yang|🔇 mute|🔊 loud speaker|🔍 search magnifier|🔗 link|🏁 checkered flag finish|🚩 red flag|🇦🇺 australia flag|🇨🇳 china flag|🇺🇸 usa flag|🇬🇧 uk flag|🇳🇿 new zealand flag'
};

const TAB_ICON = { Smileys: '😀', People: '👋', Nature: '🌿', Food: '🍎', Travel: '✈️', Activities: '⚽', Objects: '💡', Symbols: '✅', Icons: '★' };

let parsed = null;
function emojis() {
  if (parsed) return parsed;
  parsed = [];
  for (const [cat, s] of Object.entries(DATA)) {
    for (const item of s.split('|')) {
      const i = item.indexOf(' ');
      parsed.push({ e: item.slice(0, i), k: item.slice(i + 1), cat });
    }
  }
  return parsed;
}

function recent() {
  try { return JSON.parse(localStorage.getItem('nb-recent-emoji') || '[]'); } catch { return []; }
}
function remember(e) {
  const r = [e, ...recent().filter(x => x !== e)].slice(0, 16);
  localStorage.setItem('nb-recent-emoji', JSON.stringify(r));
}

let openPicker = null;
export function closeEmojiPicker() { if (openPicker) { openPicker.remove(); openPicker = null; } }

// onPick({type: 'emoji', value: '😀'} | {type: 'icon', value: 'star'})
export function openEmojiPicker(anchor, onPick, { iconsTab = true, title = '' } = {}) {
  closeEmojiPicker();
  const all = emojis();
  const search = h('input', { class: 'input emoji-search', type: 'search', placeholder: 'Search emoji', autocomplete: 'off' });
  const grid = h('div', { class: 'emoji-grid' });
  const tabs = h('div', { class: 'emoji-tabs' });
  const pop = h('div', { class: 'emoji-pop', role: 'dialog', 'aria-label': 'Emoji and icons' },
    title ? h('div', { class: 'menu-heading', text: title }) : null, search, tabs, grid);
  let cat = recent().length ? 'Recent' : 'Smileys';

  const pick = (type, value) => {
    if (type === 'emoji') remember(value);
    closeEmojiPicker();
    onPick({ type, value });
  };
  const btn = (content, label, fn, isIcon) => {
    const b = h('button', { class: `emoji-btn${isIcon ? ' is-icon' : ''}`, type: 'button', title: label });
    if (isIcon) b.innerHTML = icon(content, 20); else b.textContent = content;
    b.addEventListener('pointerdown', e => e.preventDefault());
    b.addEventListener('click', fn);
    return b;
  };
  const draw = () => {
    grid.innerHTML = '';
    const q = search.value.trim().toLowerCase();
    let list;
    if (q) {
      list = all.filter(x => x.k.includes(q));
      if (iconsTab) {
        for (const name of INSERTABLE_ICONS.filter(n => n.toLowerCase().includes(q))) grid.append(btn(name, `${name} icon`, () => pick('icon', name), true));
      }
    } else if (cat === 'Icons') {
      for (const name of INSERTABLE_ICONS) grid.append(btn(name, `${name} icon`, () => pick('icon', name), true));
      return;
    } else if (cat === 'Recent') {
      list = recent().map(e => all.find(x => x.e === e) || { e, k: '' });
    } else {
      list = all.filter(x => x.cat === cat);
    }
    for (const x of list) grid.append(btn(x.e, x.k.split(' ')[0] || x.e, () => pick('emoji', x.e)));
    if (!grid.children.length) grid.append(h('p', { class: 'hint', text: 'Nothing found.' }));
  };
  const cats = [...(recent().length ? ['Recent'] : []), ...Object.keys(DATA), ...(iconsTab ? ['Icons'] : [])];
  for (const c of cats) {
    const t = h('button', { class: `emoji-tab ${c === cat ? 'active' : ''}`, type: 'button', title: c, text: c === 'Recent' ? '🕘' : TAB_ICON[c] });
    t.addEventListener('pointerdown', e => e.preventDefault());
    t.onclick = () => { cat = c; search.value = ''; [...tabs.children].forEach(x => x.classList.toggle('active', x === t)); draw(); };
    tabs.append(t);
  }
  search.addEventListener('input', draw);
  search.addEventListener('keydown', e => { if (e.key === 'Escape') closeEmojiPicker(); });
  draw();
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pw - 8)) + 'px';
  let top = r.bottom + 4;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 4);
  pop.style.top = top + 'px';
  openPicker = pop;
  if (matchMedia('(pointer: fine)').matches) setTimeout(() => search.focus(), 20);
  setTimeout(() => {
    const off = e => {
      if (openPicker === pop && !pop.contains(e.target) && !anchor.contains(e.target)) closeEmojiPicker();
      if (openPicker !== pop) document.removeEventListener('pointerdown', off, true);
    };
    document.addEventListener('pointerdown', off, true);
  }, 0);
  return pop;
}
