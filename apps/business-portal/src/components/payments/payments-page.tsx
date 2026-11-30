import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CreditCard, Loader2, Plus, Search, Wallet } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { EmptyState, PageHeading } from "@/components/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { apiClient } from "@/services/api-client";
import { formatKES } from "@/data/demo-data";
import { toast } from "sonner";

type Business = { id: string; name: string };
type Branch = { id: string; name: string; status: "active" | "inactive" };
type OrderStatus = "pending" | "processing" | "ready" | "collected" | "delivered" | "cancelled";
type OutstandingOrder = {
  id: string;
  order_number: string;
  branch_id: string;
  customer_name: string;
  customer_phone: string;
  status: OrderStatus;
  total_amount: number | string;
  paid_amount: number | string;
  outstanding_amount: number | string;
};
type PaymentSummary = {
  total_collected: number | string;
  total_outstanding: number | string;
  outstanding_orders: OutstandingOrder[];
};
type Payment = {
  id: string;
  order_id: string | null;
  branch_id: string;
  customer_name: string | null;
  amount: number | string;
  method: "cash" | "mpesa" | "card" | "bank_transfer" | "other";
  reference: string | null;
  status: "pending" | "completed" | "failed" | "refunded";
  paid_at: string;
  order_number: string | null;
  order_customer_name: string | null;
};
type PaymentListResponse = {
  payments: Payment[];
  pagination: { total_records: number; total_pages: number };
};

const methodLabels: Record<Payment["method"], string> = {
  cash: "Cash",
  mpesa: "M-Pesa",
  card: "Card",
  bank_transfer: "Bank transfer",
  other: "Other",
};

const dateTime = (value: string) =>
  new Intl.DateTimeFormat("en-KE", { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value),
  );

export function PaymentsPage() {
  const [business, setBusiness] = useState<Business | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [branchFilter, setBranchFilter] = useState("all");
  const [orderId, setOrderId] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<Payment["method"]>("mpesa");
  const [reference, setReference] = useState("");

  async function loadPayments() {
    setLoading(true);
    try {
      const businessResponse = await apiClient.get<{ businesses: Business[] }>("/v1/businesses");
      const currentBusiness = businessResponse.businesses?.[0];
      if (!currentBusiness) {
        setBusiness(null);
        setBranches([]);
        setPayments([]);
        setSummary(null);
        return;
      }
      setBusiness(currentBusiness);
      const [branchResponse, paymentResponse, summaryResponse] = await Promise.all([
        apiClient.get<{ branches: Branch[] }>(`/v1/businesses/${currentBusiness.id}/branches`),
        apiClient.get<PaymentListResponse>(
          `/v1/businesses/${currentBusiness.id}/payments?page=1&limit=100`,
        ),
        apiClient.get<{ summary: PaymentSummary }>(
          `/v1/businesses/${currentBusiness.id}/payments/summary`,
        ),
      ]);
      setBranches(branchResponse.branches ?? []);
      setPayments(paymentResponse.payments ?? []);
      setSummary(summaryResponse.summary);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load payments.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPayments();
  }, []);

  const outstandingOrders = summary?.outstanding_orders ?? [];
  const totalCollected = Number(summary?.total_collected ?? 0);
  const totalOutstanding = Number(summary?.total_outstanding ?? 0);

  const filteredPayments = useMemo(
    () =>
      payments.filter((payment) => {
        const branchName = branches.find((branch) => branch.id === payment.branch_id)?.name ?? "";
        const haystack = [
          payment.customer_name ?? "",
          payment.order_customer_name ?? "",
          payment.reference ?? "",
          payment.order_number ?? "",
          methodLabels[payment.method],
          branchName,
        ]
          .join(" ")
          .toLowerCase();
        return (
          haystack.includes(query.toLowerCase()) &&
          (branchFilter === "all" || payment.branch_id === branchFilter)
        );
      }),
    [payments, branches, query, branchFilter],
  );

  const selectedOrder = outstandingOrders.find((order) => order.id === orderId);
  const selectedBalance = selectedOrder ? Number(selectedOrder.outstanding_amount) : 0;

  function openRecordDialog() {
    const firstOrder = outstandingOrders[0];
    setOrderId(firstOrder?.id ?? "");
    setAmount(firstOrder ? String(Number(firstOrder.outstanding_amount)) : "");
    setMethod("mpesa");
    setReference("");
    setDialogOpen(true);
  }

  function changeOrder(nextOrderId: string) {
    setOrderId(nextOrderId);
    const nextOrder = outstandingOrders.find((order) => order.id === nextOrderId);
    setAmount(nextOrder ? String(Number(nextOrder.outstanding_amount)) : "");
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!business || !selectedOrder) return;
    const parsedAmount = Number(amount);

    if (
      !Number.isFinite(parsedAmount) ||
      parsedAmount <= 0 ||
      Math.abs(parsedAmount * 100 - Math.round(parsedAmount * 100)) >= 1e-8
    ) {
      toast.error("Enter a valid payment amount with up to two decimal places.");
      return;
    }
    setSaving(true);
    try {
      await apiClient.post<{ success: boolean }>(`/v1/businesses/${business.id}/payments`, {
        order_id: selectedOrder.id,
        amount: parsedAmount,
        method,
        reference: reference.trim() || null,
      });
      setDialogOpen(false);
      toast.success(`Payment of ${formatKES(parsedAmount)} recorded.`);
      await loadPayments();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to record payment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell>
      <PageHeading
        eyebrow="Financial management"
        title="Payments"
        description="Track collections, outstanding order balances and payment references."
        action={
          <Button
            onClick={openRecordDialog}
            disabled={!business || loading || outstandingOrders.length === 0}
          >
            <Plus className="size-4" /> Record payment
          </Button>
        }
      />

      {business && (
        <p className="mb-4 text-xs text-muted-foreground">
          Business: <span className="font-medium text-foreground">{business.name}</span>
        </p>
      )}

      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        <section className="rounded-lg border border-border bg-card p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-muted-foreground">Payments collected</p>
            <span className="grid size-8 place-items-center rounded-md bg-secondary text-primary">
              <Wallet className="size-4" />
            </span>
          </div>
          <p className="mt-3 text-2xl font-semibold tabular-nums">
            {loading ? "—" : formatKES(totalCollected)}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            All completed payments in your accessible branches
          </p>
        </section>
        <section className="rounded-lg border border-border bg-card p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-muted-foreground">Outstanding order balance</p>
            <span className="grid size-8 place-items-center rounded-md bg-secondary text-primary">
              <CreditCard className="size-4" />
            </span>
          </div>
          <p className="mt-3 text-2xl font-semibold tabular-nums">
            {loading ? "—" : formatKES(totalOutstanding)}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {outstandingOrders.length} orders with an outstanding balance
          </p>
        </section>
      </div>

      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            <h2 className="text-sm font-semibold">Payment history</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {filteredPayments.length} payments in this view
            </p>
          </div>
          <div className="flex flex-col gap-2 min-[480px]:flex-row">
            <label className="relative flex-1 min-[480px]:w-56">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search payments"
                placeholder="Search payments"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="h-9 pl-9 text-xs"
              />
            </label>
            <select
              aria-label="Filter payments by branch"
              value={branchFilter}
              onChange={(event) => setBranchFilter(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-xs"
            >
              <option value="all">All branches</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading payments...
          </div>
        ) : !business ? (
          <EmptyState
            title="No business found"
            message="Your account is not linked to an active business."
          />
        ) : filteredPayments.length === 0 ? (
          <EmptyState
            title="No payments yet"
            message="Payments recorded against orders will appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <th className="px-5 py-3">Date</th>
                  <th className="px-3 py-3">Order / Customer</th>
                  <th className="px-3 py-3">Branch</th>
                  <th className="px-3 py-3">Method / Reference</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {filteredPayments.map((payment) => {
                  return (
                    <tr
                      key={payment.id}
                      className="border-b border-border last:border-0 hover:bg-muted/30"
                    >
                      <td className="whitespace-nowrap px-5 py-4 text-xs text-muted-foreground">
                        {dateTime(payment.paid_at)}
                      </td>
                      <td className="px-3 py-4">
                        <p className="text-xs font-semibold">
                          {payment.order_number ?? "Unlinked payment"}
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {payment.customer_name ?? payment.order_customer_name ?? "—"}
                        </p>
                      </td>
                      <td className="px-3 py-4 text-xs text-muted-foreground">
                        {branches.find((branch) => branch.id === payment.branch_id)?.name ?? "—"}
                      </td>
                      <td className="px-3 py-4">
                        <p className="text-xs font-medium">{methodLabels[payment.method]}</p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {payment.reference || "No reference"}
                        </p>
                      </td>
                      <td className="px-3 py-4">
                        <span
                          className={
                            payment.status === "completed"
                              ? "rounded-full border border-success/20 bg-success/10 px-2.5 py-1 text-[10px] font-semibold text-success"
                              : "rounded-full border border-border bg-muted px-2.5 py-1 text-[10px] font-semibold text-muted-foreground"
                          }
                        >
                          {payment.status}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-5 py-4 text-right text-xs font-semibold tabular-nums">
                        {formatKES(Number(payment.amount))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-border px-4 py-3 text-[11px] text-muted-foreground sm:px-5">
          Latest 100 payment records
        </div>
      </section>

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!saving) setDialogOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record a payment</DialogTitle>
            <DialogDescription>
              Record a completed payment against an order. Payments cannot exceed the outstanding
              balance.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={recordPayment} className="space-y-4">
            <label className="block space-y-1.5 text-xs font-medium">
              Order
              <select
                required
                value={orderId}
                onChange={(event) => changeOrder(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {outstandingOrders.map((order) => {
                  return (
                    <option key={order.id} value={order.id}>
                      {order.order_number} · {order.customer_name} · Due{" "}
                      {formatKES(Number(order.outstanding_amount))}
                    </option>
                  );
                })}
              </select>
            </label>
            {selectedOrder && (
              <div className="rounded-md bg-muted/40 px-3 py-2.5 text-xs">
                <div className="flex justify-between text-muted-foreground">
                  <span>Order total</span>
                  <span>{formatKES(Number(selectedOrder.total_amount))}</span>
                </div>
                <div className="mt-1 flex justify-between text-muted-foreground">
                  <span>Already paid</span>
                  <span>{formatKES(Number(selectedOrder.paid_amount))}</span>
                </div>
                <div className="mt-2 flex justify-between border-t border-border pt-2 font-semibold">
                  <span>Outstanding</span>
                  <span>{formatKES(selectedBalance)}</span>
                </div>
              </div>
            )}
            <label className="block space-y-1.5 text-xs font-medium">
              Amount (KES)
              <Input
                required
                type="number"
                min="0.01"
                max={selectedBalance}
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <label className="block space-y-1.5 text-xs font-medium">
              Payment method
              <select
                value={method}
                onChange={(event) => setMethod(event.target.value as Payment["method"])}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="mpesa">M-Pesa</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="bank_transfer">Bank transfer</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label className="block space-y-1.5 text-xs font-medium">
              Transaction reference (optional)
              <Input
                maxLength={120}
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                placeholder="e.g. M-Pesa receipt code"
              />
            </label>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  saving ||
                  !selectedOrder ||
                  !amount ||
                  Number(amount) <= 0 ||
                  Number(amount) > selectedBalance
                }
              >
                {saving && <Loader2 className="size-4 animate-spin" />} Save payment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
