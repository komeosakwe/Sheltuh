"use client";

import type { ComponentProps } from "react";
import AdminPage, { type Crumb } from "../AdminPage";
import { useSalesOnly } from "../sales-access";

const ADMIN_CRUMB: Crumb = { href: "/admin", label: "Admin" };

/**
 * AdminPage for the sales tracker's pages: "Admin" leads the trail, except for the sales role, which can't
 * open the admin hub (AdminShell), so its trail starts at the sales tracker. `crumbs` are the ones after "Admin".
 */
export default function SalesAdminPage({ crumbs = [], ...page }: Omit<ComponentProps<typeof AdminPage>, "crumbs"> & { crumbs?: Crumb[] }) {
  const salesOnly = useSalesOnly();
  return <AdminPage {...page} crumbs={salesOnly ? crumbs : [ADMIN_CRUMB, ...crumbs]} />;
}
