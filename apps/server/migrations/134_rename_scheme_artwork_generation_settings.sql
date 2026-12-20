-- 报馆图校正和方向并发只用于标准方案平面素材。保留已有设置、修订号和修改人。
ALTER TABLE artwork_generation_settings RENAME TO scheme_artwork_generation_settings;
