-- FR-02.03 movement vocabulary (receipts, adjustments, reservations, releases, sales) and the sign of each
-- movement's effect on the canonical SKU inventory (unsold_qty, reserved_qty).
-- NOT VALID: applies to all new rows; rows written before this rule (append-only, cannot be rewritten)
-- are left as they are. A fresh database validates trivially.
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_kind_valid CHECK (kind IN ('RECEIPT', 'ADJUSTMENT', 'RESERVE', 'RELEASE', 'SALE')) NOT VALID,
  ADD CONSTRAINT stock_movements_kind_effect CHECK (
    (kind = 'RECEIPT'    AND unsold_delta > 0  AND reserved_delta = 0) OR
    (kind = 'ADJUSTMENT' AND unsold_delta <> 0 AND reserved_delta = 0) OR
    (kind = 'RESERVE'    AND unsold_delta = 0  AND reserved_delta > 0) OR
    (kind = 'RELEASE'    AND unsold_delta = 0  AND reserved_delta < 0) OR
    (kind = 'SALE'       AND unsold_delta < 0  AND reserved_delta = unsold_delta)
  ) NOT VALID;

-- Reservation, release and sale movements always belong to an order line.
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_order_line_required CHECK (
    kind IN ('RECEIPT', 'ADJUSTMENT') OR order_item_id IS NOT NULL
  ) NOT VALID;

-- Catalog listing and search.
CREATE INDEX products_merchant_status_name_idx ON products (merchant_id, status, name);
CREATE INDEX stock_movements_merchant_inventory_created_idx ON stock_movements (merchant_id, inventory_id, created_at);
