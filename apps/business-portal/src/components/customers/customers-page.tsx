import { useEffect, useState, type FormEvent } from "react";
import {
  Search,
  UsersRound,
  UserRound,
  Loader2,
  Pencil,
  Plus,
  Phone,
  Mail,
  Wallet,
  ClipboardList,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { EmptyState, PageHeading } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiClient } from "@/services/api-client";
import { formatKES } from "@/data/demo-data";
import { toast } from "sonner";

type Role = "platform_admin" | "owner" | "admin" | "manager" | "staff" | "unassigned";
type Business = { id: string; name: string };
type Customer = {
  id: string;
  business_id: string;
  full_name: string;
  phone: string;
  email: string | null;
  notes: string | null;
  created_at: string;
  total_orders: number;
  total_order_value: number;
  lifetime_spending: number;
  outstanding_balance: number;
};
type Order = {
  id: string;
  order_number: string;
  status: string;
  total_amount: number;
  paid_amount: number;
  outstanding_amount: number;
  due_at: string | null;
  created_at: string;
};
type CustomerForm = { full_name: string; phone: string; email: string; notes: string };
const emptyForm: CustomerForm = { full_name: "", phone: "", email: "", notes: "" };
const money = (value: number) => formatKES(Number(value || 0));

export function CustomersPage() {
  const [business, setBusiness] = useState<Business | null>(null);
  const [role, setRole] = useState<Role>("unassigned");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<Customer | null>(null);
  const [history, setHistory] = useState<Order[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState<CustomerForm>(emptyForm);

  const canManage = role === "owner" || role === "admin";

  async function loadCustomers(search = appliedQuery, pageNumber = page) {
    setLoading(true);
    try {
      const [businessResponse, identity] = await Promise.all([
        apiClient.get<{ businesses: Business[] }>("/v1/businesses"),
        apiClient.get<{ authorization: { primary_role: Role } }>("/v1/auth/me"),
      ]);
      const currentBusiness = businessResponse.businesses?.[0] ?? null;
      setRole(identity.authorization.primary_role);
      setBusiness(currentBusiness);
      if (!currentBusiness) {
        setCustomers([]);
        return;
      }
      const suffix = search ? `&search=${encodeURIComponent(search)}` : "";
      const response = await apiClient.get<{
        customers: Customer[];
        pagination: { page: number; total_pages: number };
      }>(`/v1/businesses/${currentBusiness.id}/customers?page=${pageNumber}&limit=25${suffix}`);
      setCustomers(response.customers ?? []);
      setPage(response.pagination?.page ?? pageNumber);
      setTotalPages(Math.max(response.pagination?.total_pages ?? 1, 1));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load customers.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCustomers("");
  }, []);

  async function openCustomer(customer: Customer) {
    setSelected(customer);
    setHistory([]);
    if (!business) return;
    setHistoryLoading(true);
    try {
      const response = await apiClient.get<{ orders: Order[] }>(
        `/v1/businesses/${business.id}/customers/${customer.id}`,
      );
      setHistory(response.orders ?? []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load customer history.");
    } finally {
      setHistoryLoading(false);
    }
  }

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setFormOpen(true);
  }

  function openEdit(customer: Customer) {
    setEditing(customer);
    setForm({
      full_name: customer.full_name,
      phone: customer.phone,
      email: customer.email ?? "",
      notes: customer.notes ?? "",
    });
    setFormOpen(true);
  }

  async function saveCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!business) return;
    setSaving(true);
    const payload = {
      full_name: form.full_name.trim(),
      phone: form.phone.trim(),
      email: form.email.trim() || null,
      notes: form.notes.trim() || null,
    };
    try {
      const response = editing
        ? await apiClient.patch<{ customer: Customer }>(
            `/v1/businesses/${business.id}/customers/${editing.id}`,
            payload,
          )
        : await apiClient.post<{ customer: Customer }>(
            `/v1/businesses/${business.id}/customers`,
            payload,
          );
      if (editing) {
        setCustomers((current) =>
          current.map((item) =>
            item.id === editing.id ? { ...item, ...response.customer } : item,
          ),
        );
        setSelected((current) =>
          current?.id === editing.id ? { ...current, ...response.customer } : current,
        );
        toast.success("Customer profile updated.");
      } else {
        setCustomers((current) =>
          [...current, response.customer].sort((a, b) => a.full_name.localeCompare(b.full_name)),
        );
        toast.success("Customer added.");
      }
      setFormOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save customer.");
    } finally {
      setSaving(false);
    }
  }

  function searchCustomers(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppliedQuery(query.trim());
    void loadCustomers(query.trim(), 1);
  }

  return (
    <AppShell>
      <PageHeading
        eyebrow="Customer relationships"
        title="Customers"
        description="Business customer records, order history and account balances."
        action={
          canManage ? (
            <Button className="h-9" onClick={openCreate}>
              <Plus className="size-4" /> Add customer
            </Button>
          ) : undefined
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Customers on page", value: customers.length, icon: UsersRound },
          {
            label: "Orders on page",
            value: customers.reduce((sum, item) => sum + item.total_orders, 0),
            icon: ClipboardList,
          },
          {
            label: "Paid on page",
            value: money(customers.reduce((sum, item) => sum + Number(item.lifetime_spending), 0)),
            icon: Wallet,
          },
          {
            label: "Outstanding on page",
            value: money(
              customers.reduce((sum, item) => sum + Number(item.outstanding_balance), 0),
            ),
            icon: Wallet,
          },
        ].map(({ label, value, icon: Icon }) => (
          <div key={label} className="rounded-lg border border-border bg-card p-4">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Icon className="size-4" />
              <span className="text-xs">{label}</span>
            </div>
            <p className="mt-2 truncate text-xl font-semibold tabular-nums">
              {loading ? "—" : value}
            </p>
          </div>
        ))}
      </div>

      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold">Customer directory</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {business ? business.name : "No business assigned"} · {customers.length} records
            </p>
          </div>
          <form onSubmit={searchCustomers} className="flex gap-2">
            <label className="relative min-w-0 flex-1 sm:w-64">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search customers"
                placeholder="Name or phone number"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="h-9 pl-9 text-xs"
              />
            </label>
            <Button type="submit" variant="outline" className="h-9">
              Search
            </Button>
          </form>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading customers…
          </div>
        ) : !business ? (
          <EmptyState
            title="No business found"
            message="Your account is not linked to an active business."
          />
        ) : customers.length === 0 ? (
          <EmptyState
            title="No customers found"
            message={
              appliedQuery
                ? "Try a different name or phone number."
                : "Customers will appear here when orders are created, or when an admin adds a customer."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-3 py-3">Phone</th>
                  <th className="px-3 py-3 text-right">Orders</th>
                  <th className="px-3 py-3 text-right">Paid</th>
                  <th className="px-3 py-3 text-right">Outstanding</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((customer) => (
                  <tr
                    key={customer.id}
                    className="border-b border-border last:border-0 hover:bg-muted/30"
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <span className="grid size-9 place-items-center rounded-full bg-secondary text-primary">
                          <UserRound className="size-4" />
                        </span>
                        <div>
                          <p className="text-xs font-semibold">{customer.full_name}</p>
                          <p className="mt-1 text-[10px] text-muted-foreground">
                            {customer.email || "No email"}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-4 text-xs text-muted-foreground">{customer.phone}</td>
                    <td className="px-3 py-4 text-right text-xs tabular-nums">
                      {customer.total_orders}
                    </td>
                    <td className="px-3 py-4 text-right text-xs tabular-nums">
                      {money(customer.lifetime_spending)}
                    </td>
                    <td className="px-3 py-4 text-right text-xs font-medium tabular-nums">
                      {money(customer.outstanding_balance)}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8"
                        onClick={() => void openCustomer(customer)}
                      >
                        View profile
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!loading && customers.length > 0 && (
          <div className="flex items-center justify-between border-t border-border px-4 py-3">
            <p className="text-[11px] text-muted-foreground">
              Page {page} of {totalPages}
            </p>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8"
                disabled={page <= 1}
                onClick={() => void loadCustomers(appliedQuery, page - 1)}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8"
                disabled={page >= totalPages}
                onClick={() => void loadCustomers(appliedQuery, page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </section>

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>{selected.full_name}</DialogTitle>
                <DialogDescription>Customer profile and order account summary.</DialogDescription>
              </DialogHeader>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Orders", String(selected.total_orders)],
                  ["Order value", money(selected.total_order_value)],
                  ["Paid", money(selected.lifetime_spending)],
                  ["Outstanding", money(selected.outstanding_balance)],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-md bg-muted/50 p-3">
                    <p className="text-[10px] text-muted-foreground">{label}</p>
                    <p className="mt-1 text-sm font-semibold tabular-nums">{value}</p>
                  </div>
                ))}
              </div>
              <div className="grid gap-2 text-xs sm:grid-cols-2">
                <p className="flex items-center gap-2">
                  <Phone className="size-3.5 text-muted-foreground" />
                  {selected.phone}
                </p>
                <p className="flex items-center gap-2">
                  <Mail className="size-3.5 text-muted-foreground" />
                  {selected.email || "No email provided"}
                </p>
              </div>
              {selected.notes && (
                <p className="rounded-md bg-muted/40 p-3 text-xs text-muted-foreground">
                  {selected.notes}
                </p>
              )}
              <div>
                <h3 className="mb-2 text-sm font-semibold">Order history</h3>
                {historyLoading ? (
                  <div className="flex items-center gap-2 py-5 text-xs text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" /> Loading history…
                  </div>
                ) : history.length === 0 ? (
                  <p className="py-5 text-xs text-muted-foreground">
                    No orders are visible for this customer.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {history.map((order) => (
                      <div
                        key={order.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3"
                      >
                        <div>
                          <p className="text-xs font-semibold">{order.order_number}</p>
                          <p className="mt-1 text-[10px] capitalize text-muted-foreground">
                            {order.status} ·{" "}
                            {new Date(order.created_at).toLocaleDateString("en-KE")}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-xs font-semibold">{money(order.total_amount)}</p>
                          <p className="mt-1 text-[10px] text-muted-foreground">
                            Balance {money(order.outstanding_amount)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <DialogFooter>
                {canManage && (
                  <Button variant="outline" onClick={() => openEdit(selected)}>
                    <Pencil className="size-4" /> Edit profile
                  </Button>
                )}
                <Button onClick={() => setSelected(null)}>Close</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Edit customer" : "Add customer"}</DialogTitle>
            <DialogDescription>
              Customer records are shared across the business; branch access still controls order
              visibility.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveCustomer} className="space-y-3">
            <label className="block space-y-1.5 text-xs font-medium">
              Full name
              <Input
                required
                minLength={2}
                value={form.full_name}
                onChange={(event) =>
                  setForm((current) => ({ ...current, full_name: event.target.value }))
                }
              />
            </label>
            <label className="block space-y-1.5 text-xs font-medium">
              Phone number
              <Input
                required
                value={form.phone}
                onChange={(event) =>
                  setForm((current) => ({ ...current, phone: event.target.value }))
                }
                placeholder="+254…"
              />
            </label>
            <label className="block space-y-1.5 text-xs font-medium">
              Email (optional)
              <Input
                type="email"
                value={form.email}
                onChange={(event) =>
                  setForm((current) => ({ ...current, email: event.target.value }))
                }
              />
            </label>
            <label className="block space-y-1.5 text-xs font-medium">
              Notes (optional)
              <textarea
                value={form.notes}
                onChange={(event) =>
                  setForm((current) => ({ ...current, notes: event.target.value }))
                }
                rows={3}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setFormOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                {editing ? "Save changes" : "Add customer"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
