UPDATE prompt_templates
SET body = replace(
      body,
      'walls 仅记录真正落地的墙、立边、转角墩和短折返隔墙。悬空门楣',
      'walls 仅记录真正落地的墙、立边、转角墩和短折返隔墙。每道墙增加 lengthMm：图片有明确该墙段尺寸标注时填写整数毫米，否则填 null；已知场地尺寸配合墙体明确贴边且连续时，可以按整条边估算长度，但必须在 checks 标记待复核。悬空门楣'
    ),
    revision = revision + 1,
    updated_at = now()
WHERE purpose = 'booth_plan'
  AND industry_id IS NULL
  AND style_id IS NULL
  AND body LIKE '%topStructures%'
  AND body NOT LIKE '%每道墙增加 lengthMm%';
