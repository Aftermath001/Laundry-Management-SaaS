import { createFileRoute } from "@tanstack/react-router";
import { CustomersPage } from "@/components/customers/customers-page";
import { pageMetadata } from "@/lib/seo";

export const Route = createFileRoute("/customers")({
  head: () => ({
    meta: pageMetadata("Customers", "Manage customer profiles, order history and balances."),
  }),
  component: CustomersPage,
});
