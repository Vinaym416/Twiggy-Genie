CREATE TABLE "group_orders" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "restaurant_id" VARCHAR(16) NOT NULL,
    "token_hash" TEXT NOT NULL,
    "max_total" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "group_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "group_items" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "dish_id" VARCHAR(16) NOT NULL,
    "quantity" INTEGER NOT NULL,
    CONSTRAINT "group_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "group_orders_token_hash_key" ON "group_orders"("token_hash");
CREATE INDEX "group_orders_owner_id_expires_at_idx" ON "group_orders"("owner_id", "expires_at");
CREATE UNIQUE INDEX "group_items_group_id_user_id_dish_id_key" ON "group_items"("group_id", "user_id", "dish_id");
CREATE INDEX "group_items_dish_id_idx" ON "group_items"("dish_id");
ALTER TABLE "group_orders" ADD CONSTRAINT "group_orders_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "group_orders" ADD CONSTRAINT "group_orders_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "group_items" ADD CONSTRAINT "group_items_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "group_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "group_items" ADD CONSTRAINT "group_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "group_items" ADD CONSTRAINT "group_items_dish_id_fkey" FOREIGN KEY ("dish_id") REFERENCES "dishes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;