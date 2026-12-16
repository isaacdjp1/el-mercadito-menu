import type { Metadata } from "next";
import { ProductsAdmin } from "./products-admin";

export const metadata: Metadata = { title: "Menu & products" };

export default function ProductsPage() {
  return <ProductsAdmin />;
}
