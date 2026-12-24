ALTER TABLE design_bom_rule_versions
  ADD COLUMN product_system_id uuid REFERENCES dictionary_items(id),
  ADD COLUMN description text NOT NULL DEFAULT '';

DO $$
DECLARE system_id uuid;
BEGIN
  SELECT i.id INTO STRICT system_id FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id
    WHERE d.code='product_system' AND i.item_value IN ('fs62_fabric','FS62布框');
  UPDATE design_bom_rule_versions SET product_system_id=system_id;
END $$;

ALTER TABLE design_bom_rule_versions
  ALTER COLUMN product_system_id SET NOT NULL,
  DROP CONSTRAINT fs62_bom_rule_versions_pkey,
  ADD PRIMARY KEY(product_system_id,version);

CREATE TABLE design_bom_rule_drafts (
  product_system_id uuid PRIMARY KEY,
  base_version integer NOT NULL,
  revision integer GENERATED ALWAYS AS IDENTITY,
  settings jsonb NOT NULL CHECK(jsonb_typeof(settings)='object'),
  description text NOT NULL,
  updated_by uuid REFERENCES admins(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(product_system_id,base_version) REFERENCES design_bom_rule_versions(product_system_id,version)
);

-- Freeze the original defaults for this migration. Existing site settings always win.
INSERT INTO design_bom_rule_versions(product_system_id,version,description,settings)
SELECT product_system_id,version+1,'迁移现有生效规则，补全 FS62 物料配置',
'{
  "frames": [
    {
      "sku": "FS62-310x2976",
      "name": "带孔铝直框",
      "width": 310,
      "height": 2976,
      "enabled": true
    },
    {
      "sku": "FS62-310x2480",
      "name": "带孔铝直框",
      "width": 310,
      "height": 2480,
      "enabled": true
    },
    {
      "sku": "FS62-310x1984",
      "name": "带孔铝直框",
      "width": 310,
      "height": 1984,
      "enabled": true
    },
    {
      "sku": "FS62-310x1488",
      "name": "带孔铝直框",
      "width": 310,
      "height": 1488,
      "enabled": true
    },
    {
      "sku": "FS62-310x992",
      "name": "带孔铝直框",
      "width": 310,
      "height": 992,
      "enabled": true
    },
    {
      "sku": "FS62-310x496",
      "name": "带孔铝直框",
      "width": 310,
      "height": 496,
      "enabled": true
    },
    {
      "sku": "FS62-496x2976",
      "name": "带孔铝直框",
      "width": 496,
      "height": 2976,
      "enabled": true
    },
    {
      "sku": "FS62-496x2480",
      "name": "带孔铝直框",
      "width": 496,
      "height": 2480,
      "enabled": true
    },
    {
      "sku": "FS62-496x1984",
      "name": "带孔铝直框",
      "width": 496,
      "height": 1984,
      "enabled": true
    },
    {
      "sku": "FS62-496x1488",
      "name": "带孔铝直框",
      "width": 496,
      "height": 1488,
      "enabled": true
    },
    {
      "sku": "FS62-496x992",
      "name": "带孔铝直框",
      "width": 496,
      "height": 992,
      "enabled": true
    },
    {
      "sku": "FS62-496x496",
      "name": "带孔铝直框",
      "width": 496,
      "height": 496,
      "enabled": true
    },
    {
      "sku": "FS62-992x2976",
      "name": "带孔铝直框",
      "width": 992,
      "height": 2976,
      "enabled": true
    },
    {
      "sku": "FS62-992x2480",
      "name": "带孔铝直框",
      "width": 992,
      "height": 2480,
      "enabled": true
    },
    {
      "sku": "FS62-992x1984",
      "name": "带孔铝直框",
      "width": 992,
      "height": 1984,
      "enabled": true
    },
    {
      "sku": "FS62-992x1488",
      "name": "带孔铝直框",
      "width": 992,
      "height": 1488,
      "enabled": true
    },
    {
      "sku": "FS62-992x992",
      "name": "带孔铝直框",
      "width": 992,
      "height": 992,
      "enabled": true
    }
  ],
  "doors": [
    {
      "height": 1984,
      "sku": "FS62-992x1984M",
      "name": "FS62 成品门",
      "enabled": true
    },
    {
      "height": 2418,
      "sku": "FS62-992x2418M",
      "name": "FS62 成品门",
      "enabled": true
    },
    {
      "height": 2480,
      "sku": "FS62-992x2480M",
      "name": "FS62 成品门",
      "enabled": true
    },
    {
      "height": 2976,
      "sku": "FS62-992x2976M",
      "name": "FS62 成品门",
      "enabled": true
    }
  ],
  "splitting": {
    "horizontal": [
      992,
      496
    ],
    "narrow": [
      992,
      496
    ],
    "wide": [
      2480,
      992,
      496
    ],
    "end": [
      2976,
      2480,
      1984,
      1488,
      992,
      496
    ],
    "arch": [
      2976,
      2480,
      1984,
      1488,
      992,
      496
    ]
  },
  "connections": {
    "bolt": [
      {
        "sku": "FS62-AC0001",
        "name": "大螺栓组合件",
        "spec": "框间拼接与对应转角",
        "quantity": 1,
        "unit": "套"
      }
    ],
    "column": [
      {
        "sku": "FS62-AC0027",
        "name": "立柱连接大螺丝",
        "spec": "墙端与立柱连接，按短边孔位计量",
        "quantity": 1,
        "unit": "个"
      }
    ],
    "corner": [
      {
        "sku": "FS62-AC0014",
        "name": "90° 转角连接件",
        "spec": "按平面所选形式",
        "quantity": 1,
        "unit": "件"
      },
      {
        "sku": "FS62-AC0002",
        "name": "转角连接螺丝",
        "spec": "用于直角连接件",
        "quantity": 2,
        "unit": "个"
      }
    ],
    "side": [
      {
        "sku": "FS62-AC0015",
        "name": "90° 转角连接件",
        "spec": "按平面所选形式",
        "quantity": 1,
        "unit": "件"
      },
      {
        "sku": "FS62-AC0002",
        "name": "转角连接螺丝",
        "spec": "用于直角连接件",
        "quantity": 2,
        "unit": "个"
      }
    ],
    "seam": [
      {
        "sku": "FS62-AC0016",
        "name": "90° 转角连接件",
        "spec": "按平面所选形式",
        "quantity": 1,
        "unit": "件"
      },
      {
        "sku": "FS62-AC0002",
        "name": "转角连接螺丝",
        "spec": "用于直角连接件",
        "quantity": 1,
        "unit": "个"
      }
    ],
    "raised": [
      {
        "sku": "FS62-AC0017",
        "name": "90° 转角连接件",
        "spec": "按平面所选形式",
        "quantity": 1,
        "unit": "件"
      },
      {
        "sku": "FS62-AC0002",
        "name": "转角连接螺丝",
        "spec": "用于直角连接件",
        "quantity": 2,
        "unit": "个"
      }
    ],
    "arch": [
      {
        "sku": "FS62-AC0015",
        "name": "90° 转角连接件",
        "spec": "按平面所选形式",
        "quantity": 1,
        "unit": "件"
      },
      {
        "sku": "FS62-AC0002",
        "name": "转角连接螺丝",
        "spec": "用于直角连接件",
        "quantity": 2,
        "unit": "个"
      }
    ]
  },
  "middleBolt": true,
  "columnSku": "W3094",
  "capSku": "FS62-AC0031",
  "topCaps": 1,
  "bottomCaps": 1,
  "graphicSku": "MCZ-02",
  "hemMm": 0,
  "trimMm": 0,
  "carpetSku": "",
  "wastePercent": 0,
  "areaDecimals": 3,
  "fixtureUnits": {
    "meeting": "组",
    "counter": "件",
    "display": "件",
    "other": "件"
  }
}'::jsonb || settings
FROM design_bom_rule_versions ORDER BY version DESC LIMIT 1;

UPDATE admin_roles SET permission_codes = array_cat(permission_codes,ARRAY(
 SELECT code FROM unnest(ARRAY['design-bom-rules.simulate','design-bom-rules.publish']) AS permissions(code)
 WHERE NOT (code=ANY(permission_codes))
)), revision=revision+1, updated_at=now()
WHERE name='ROLE_ADMIN' AND 'design-bom-rules.write'=ANY(permission_codes);
