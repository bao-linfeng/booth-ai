UPDATE prompt_templates
SET body = replace(
      body,
      '厚墙/箱体只有在可见端面或多个结构面证实后才判为厚墙。',
      '厚墙/箱体只有在可见端面或多个结构面证实后才判为厚墙。平面拓扑必须按参考图逐段还原：明确区分连续后墙、真正沿侧边延伸的侧墙、靠前方的短前墙/立面和顶部构件；前墙与后墙之间若可见开敞区域，不得补成连续侧墙或中间墙。墙的厚度按可见结构面及 FS62 模块估算，不能把透视投影宽度当实际厚度；不确定的墙长、厚度和是否连续分别标为待核。顶部造型跨越转角时，按依附的每一面墙分别输出对应投影段，并各自填写 hostWall、方向和偏移，不得因此虚构连接处或中段墙体。'
    ),
    revision = revision + 1,
    updated_at = now()
WHERE purpose = 'booth_plan'
  AND industry_id IS NULL
  AND style_id IS NULL
  AND body LIKE '%厚墙/箱体只有在可见端面或多个结构面证实后才判为厚墙.%'
  AND body NOT LIKE '%前墙与后墙之间若可见开敞区域%';
