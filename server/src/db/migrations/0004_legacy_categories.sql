-- Map vehicle and delivery category codes of the former default lists to the
-- site defaults, so upgraded records keep a category the forms offer and the
-- interface can label. Organizations that saved their own category list keep
-- their codes untouched (their list still defines them).

UPDATE vehicles
SET category = CASE category
    WHEN 'MOTORCYCLE' THEN 'TWO_WHEELER'
    WHEN 'VAN' THEN 'GOODS_VEHICLE'
    WHEN 'TRUCK' THEN 'GOODS_VEHICLE'
    WHEN 'SERVICE_VEHICLE' THEN 'SITE_VEHICLE'
  END
WHERE category IN ('MOTORCYCLE', 'VAN', 'TRUCK', 'SERVICE_VEHICLE')
  AND NOT EXISTS (SELECT 1 FROM settings s WHERE s.organization_id = vehicles.organization_id AND s.key = 'vehicle.categories');

UPDATE deliveries
SET category = CASE category
    WHEN 'COURIER' THEN 'PARCEL'
    WHEN 'SUPPLIER' THEN 'OTHER'
  END
WHERE category IN ('COURIER', 'SUPPLIER')
  AND NOT EXISTS (SELECT 1 FROM settings s WHERE s.organization_id = deliveries.organization_id AND s.key = 'delivery.categories');
