/* Offline interpretation of the controls exposed by this booth demo. */
(() => {
  'use strict';
  const chineseDigits = {零:0,〇:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
  const num = '(?:\\d+(?:\\.\\d+)?|[零〇一二两三四五六七八九十]+(?:点[零〇一二三四五六七八九]+)?)';
  const length = num + '(?:\\s*(?:毫米|mm|厘米|cm|米(?:[0-9零〇一二两三四五六七八九]+)?|m))?';
  const regex = source => new RegExp(source, 'giu');
  function decimal(str) {
    if (!Number.isNaN(Number(str))) return Number(str);
    const digitString = part => [...part].map(d => chineseDigits[d] ?? d).join('');
    const [integer, fraction] = str.split('点');
    let n;
    if (integer.includes('十')) {
      const [tens, ones] = integer.split('十');
      n = Number(tens ? digitString(tens) : 1) * 10 + Number(digitString(ones) || 0);
    } else n = Number(digitString(integer));
    return fraction ? n + Number('0.' + digitString(fraction)) : n;
  }
  function meters(token) {
    const value = token.toLowerCase().replace(/\s/g, '');
    if (/毫米|mm/u.test(value)) return decimal(value.replace(/毫米|mm/u,'')) / 1000;
    if (/厘米|cm/u.test(value)) return decimal(value.replace(/厘米|cm/u,'')) / 100;
    const [main, fraction] = value.split(/[米m]/);
    if (!fraction) return decimal(main);
    return decimal(main) + Number('0.' + [...fraction].map(d => chineseDigits[d] ?? d).join(''));
  }
  const fieldNames = {width:'展位宽度',depth:'展位进深',height:'场馆限高',stations:'体验位',wings:'墙体布局',outer:'侧墙外画面',style:'画面配色',carpet:'地毯',brand:'展示品牌',category:'展示品类',entry:'入口'};
  const options = {
    wings:{both:'后墙和左右侧墙',left:'后墙和左侧墙',right:'后墙和右侧墙',none:'仅保留后墙'},
    outer:{true:'安装',false:'取消'}, entry:{front:'前侧',back:'后侧'},
    style:{sound:'深海蓝',warm:'暖陶色',mono:'石墨灰'},carpet:{gray:'灰色短绒',charcoal:'炭灰短绒',sand:'沙色短绒'},
    category:{audio:'耳机',tech:'数码产品',custom:'其他展品'}
  };
  function display(field,value) {
    if (options[field]) return options[field][value];
    if (['width','depth','height'].includes(field)) return value + ' m';
    return field === 'stations' ? value + ' 个' : String(value);
  }
  function parse(input,config = {}) {
    const text = String(input ?? '').normalize('NFKC').trim();
    let remaining = text;
    const changes = {}, matched = [], unhandled = [], candidates = new Map(), invalid = new Set();
    function offer(key,value,supported = true) {
      if (!supported) {
        invalid.add(key);
        unhandled.push(fieldNames[key] + '「' + display(key,value) + '」超出此样板的可选范围。');
        return;
      }
      if (!candidates.has(key)) candidates.set(key,new Set());
      candidates.get(key).add(value);
    }
    function scan(pattern, callback, handlesNegation = false) {
      // Spaces would let a later pattern accidentally bridge two consumed clauses.
      const before = remaining;
      remaining = remaining.replace(pattern,(...parts) => {
        const start = parts.at(-2);
        if (!handlesNegation && /(?:不是|不要|不想要|不想|不需要|取消|去掉|别用|不用|别选|排除|不要用|不使用|不选)\s*$/u.test(before.slice(0,start))) return parts[0];
        callback(...parts.slice(0,-2));
        return '\u0000'.repeat(parts[0].length);
      });
    }
    function dimension(key,v) {
      offer(key,v,(key === 'width' ? [3,4,5,6] : [3,4]).includes(v));
    }
    function seats(n) { const v = decimal(n); offer('stations',v,Number.isInteger(v) && v >= 1 && v <= 6); }
    const assign = '(?:为|是|设为|改为|改成|调整为|限制在|要|选|用|换成|[:=])?\\s*';
    // Quoted names can contain punctuation. Unquoted names stop at clauses / other fields.
    const brandHead = '(?:品牌名称|品牌名|品牌|墙上文字|墙上写|品牌字样|logo)\\s*(?:改成|改为|写成|换成|设置为|设为|叫做|叫|写|为|是|用)?\\s*[:=]?\\s*';
    scan(regex(brandHead + '[“"「《]([^”"」》\\n]{1,64})[”"」》]'),(_,name) => offer('brand',name.trim()));
    scan(regex(brandHead + '([a-z0-9\\u3400-\\u9fff][^，,。;；!！?？\\n\\u0000]{0,63}?)(?=\\s*(?:[,，。;；!！?？\\n\\u0000]|$|(?:然后|另外|同时|并且)|(?:\\s|，|,)+(?:限高|地毯|侧墙|入口|配色|品牌)))'),(_,name) => offer('brand',name.trim()));

    const setHeight = token => { const v=meters(token); offer('height',v,Number.isFinite(v) && v>0 && v<=20); };
    scan(regex('(?:场馆(?:的)?限高|限高|层高|高度(?:上限)?|总高|最高|不得高于|不高于|不超(?:过)?)\\s*(?:不超(?:过)?|最多|不能超过|至多|≤|小于等于|为|是|设为|改成|改为|[:=])?\\s*(' + length + ')'),(_,n)=>setHeight(n),true);
    scan(regex('(' + length + ')\\s*(?:的)?(?:限高|高度上限)'),(_,n)=>setHeight(n));
    // Honor explicitly named width/depth. An unlabelled pair names the long and short sides.
    scan(regex('(?:宽(?:度)?|开间|面宽)\\s*' + assign + '(' + length + ')'),(_,n)=>dimension('width',meters(n)));
    scan(regex('(?:进深|纵深|深度|深)\\s*' + assign + '(' + length + ')'),(_,n)=>dimension('depth',meters(n)));
    scan(regex('(' + length + ')\\s*(?:米)?宽'),(_,n)=>dimension('width',meters(n)));
    scan(regex('(' + length + ')\\s*(?:米)?深'),(_,n)=>dimension('depth',meters(n)));
    scan(regex('(' + length + ')\\s*(?:[×xX*✕]|乘以|乘)\\s*(' + length + ')'),(_,left,right)=>{
      const a=meters(left), b=meters(right);
      dimension('width',Math.max(a,b)); dimension('depth',Math.min(a,b));
    });
    const stationWord = '(?:(?:耳机)?试听|体验|试用|互动|陈列|展示)(?:工位|位置|点位|位|点|席位)';
    scan(regex('(' + num + ')\\s*(?:个|组|处|席|台)?\\s*' + stationWord),(_,n)=>seats(n));
    scan(regex(stationWord + '(?:数量)?\\s*' + assign + '(' + num + ')\\s*(?:个|组|处|席|台)?'),(_,n)=>seats(n));
    scan(regex('(' + num + ')\\s*(?:副|台|只)\\s*(?:用于)?(?:试听|体验)(?:的)?(?:耳机|产品|样机)?'),(_,n)=>seats(n));
    scan(regex('(?:同时)?\\s*(' + num + ')\\s*(?:个)?人\\s*(?:同时)?\\s*(?:试听|体验|试用)'),(_,n)=>seats(n));
    scan(regex('(?:同时)?(?:试听|体验|试用)(?:人数)?\\s*' + assign + '(' + num + ')\\s*(?:个)?人'),(_,n)=>seats(n));
    const outer = '(?:(?:两侧|两面|两边|左右|左右两侧|左右两边|两翼|翼墙|两翼墙|两侧墙|两边墙体|左右侧墙|左右翼墙|侧墙|墙体|墙)(?:墙体|翼墙|侧墙|墙)?(?:的)?\\s*)?(?:背面|外侧|外面|外立面|外向|外)(?:的)?(?:都|也)?\\s*(?:安装|装上|加上|装|加|要)?(?:的)?(?:布画面|画面|广告画|图案|海报)';
    scan(regex('(?:取消|去掉|删除|移除|撤掉|不需要|不要|不用|不装|不加|不保留|关掉|关闭)\\s*(?:安装|装|加|那个)?\\s*' + outer),()=>offer('outer',false),true);
    scan(regex(outer + '\\s*(?:都)?(?:取消|去掉|删除|撤掉|不需要|不要|不用|不装|不加|关闭)'),()=>offer('outer',false),true);
    scan(regex('(?:侧墙|翼墙|墙面|画面)?(?:只装内侧画面|只保留内侧画面|只做内侧画面|做单面画面|单面画面)'),()=>offer('outer',false));
    scan(regex('(?:安装|保留|打开|加上|添加|补上|需要|加|装|要)?\\s*' + outer),()=>offer('outer',true));
    scan(/(?:两侧墙|侧墙|翼墙|墙面|画面)?(?:内外都装画面|里外都要画面|内外双面|双面画面|双面布画|双面印画)/gu,()=>offer('outer',true));
    // A plain description of a single wall does not imply removing the opposite wall.
    const wallSide='(?:边|侧)?(?:的)?(?:翼墙|侧墙|墙体|墙)';
    scan(/(?:三|3)(?:面|边)(?:围合|围墙|有墙|搭墙|围起来)|(?:U|u|凹)形(?:布局|围合|展台|墙体)?|(?:左右|两边|两侧)(?:都|各)?(?:留|设|加|搭|要|有)(?:一面|一片)?(?:翼墙|侧墙|墙)/gu,()=>offer('wings','both'));
    scan(regex('(?:只|仅)(?:保留|留|设|做|用|搭|要)?\\s*(左|右)' + wallSide),(_,s)=>offer('wings',s==='左'?'left':'right'));
    scan(/(?:只|仅)(?:要|用|设|做|保留|留|搭)?(?:一面|一片)?(?:后墙|背墙)|(?:不要|取消|去掉|移除)(?:左右|两侧|两面|两边)?(?:的)?(?:侧墙|翼墙)|(?:一字|单面后墙)(?:形|型|布局)?/gu,()=>offer('wings','none'),true);
    scan(/(?:墙体|布局|围合)\s*(?:改成|改为|选|用|[:=])?\s*(左|右)侧(?:单墙|单侧|围合|墙)/gu,(_,s)=>offer('wings',s==='左'?'left':'right'));
    function entrySide(side) {
      const rear = /后|背/u.test(side);
      offer('entry',rear?'back':'front',!rear);
    }
    scan(/(?:入口|主入口|开放面)(?:在|朝|放在|设在|选|改到|[:=])?\s*(正前|正面|前面|前侧|前方|背面|后面|后侧|后方)/gu,(_,s)=>entrySide(s));
    scan(/(前侧|后侧|前方|后方|正面|背面)(?:为|作|做|作为)?(?:主入口|入口|开放)/gu,(_,s)=>entrySide(s));
    const colors = {gray:'浅灰色|灰色|浅灰|灰',charcoal:'炭灰色|碳灰色|深灰色|石墨灰|炭灰|碳灰|深灰|黑色',sand:'沙米色|沙色|砂色|米黄色|米色|沙金色|沙米|暖沙'};
    const toneCarpet = '(?:(?:短绒|植绒|短绒植绒)\\s*)?地毯';
    for (const [v,words] of Object.entries(colors).sort(([a])=>a==='gray'?1:-1)) {
      scan(regex('(?:' + words + ')\\s*(?:的)?' + toneCarpet),()=>offer('carpet',v));
      scan(regex(toneCarpet + '\\s*(?:要|用|采用|选择|换成|铺|改成|设为|[:=])?\\s*(?:' + words + ')(?:色)?'),()=>offer('carpet',v));
    }
    const palettes = {sound:'声学蓝|声浪蓝|经典蓝|深海蓝|蓝色声场|科技蓝|午夜蓝|蓝调|深蓝色|深蓝|声波蓝',warm:'暖陶色|陶土色|暖木色|暖色调|暖沙色|琥珀橙|暖橙色|暖木|暖色|暖橙|日落橙',mono:'石墨灰|黑白极简|极简黑白|黑白灰|黑白|单色|黑白调'};
    for(const [v,words] of Object.entries(palettes)) {
      scan(regex('(?:整体|主题|风格|配色|画面)?\\s*(?:用|改成|换成|设为|选择|选)?\\s*(?:' + words + ')(?:配色|主题|风格|色系|调)?(?![\\s的]*(?:植绒)?地毯)'),()=>offer('style',v));
    }
    scan(/(?:数码产品|电子产品|科技产品|智能硬件)/gu,()=>offer('category','tech',false));
    scan(/(?:耳机展台|耳机展示|展示耳机|耳机体验|耳机展位|耳机)/gu,()=>offer('category','audio'));
    scan(/(?:通用展品|其他商品|其他展品|自定义商品)/gu,()=>offer('category','custom',false));
    for (const [key,values] of candidates) {
      if (invalid.has(key)) continue;
      if (values.size > 1) {
        unhandled.push(fieldNames[key] + '有多个选择（' + [...values].map(v=>display(key,v)).join('、') + '），请选一个。');
        continue;
      }
      const value = [...values][0]; changes[key]=value;
      matched.push(fieldNames[key] + ' · ' + display(key,value));
    }
    const leftovers = remaining.split(/[\u0000,，。;；、!！?？\r\n]/u).map(s => s.trim()).filter(Boolean);
    for (let s of leftovers) {
      s=s.replace(/^(?:(?:我(?:们)?(?:想要|希望|需要|想|要)?|给我|帮我|麻烦|请|设计|做|想做|准备|希望|希望是|想要|需要|用|改为|改成|换成|要|另(?:外)?|然后|还有|并且|同时|再|和|与|并|选|的|是|有|一个|一套|尺寸|占地|展台|展位|方案|产品|设置|安装|,|\s))+/u,'').trim();
      if (/^(?:的|展台|展位|大小|尺寸|米|m|方案|就好|即可|为|x|×|\s)*$/iu.test(s)) continue;
      if (!unhandled.includes(s)) unhandled.push(s);
    }
    return {changes,matched,unhandled};
  }
  window.FSBrief = Object.freeze({ parse });
})();
