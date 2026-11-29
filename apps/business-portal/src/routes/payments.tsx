import { createFileRoute } from "@tanstack/react-router";
import { PaymentsPage } from "@/components/payments/payments-page";
import { pageMetadata } from "@/lib/seo";

export const Route = createFileRoute("/payments")({
  head: () => ({
    meta: pageMetadata(
      "Payments",
      "Track LaundryFlow collections, payment history and outstanding order balances.",
    ),
  }),
  component: PaymentsPage,
});
