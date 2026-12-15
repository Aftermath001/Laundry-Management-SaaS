import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardList,
  Download,
  Eye,
  Loader2,
  MessageCircle,
  Plus,
  Printer,
  Search,
  Shirt,
  SlidersHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { AvatarInitials, EmptyState, PageHeading } from "@/components/shared";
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
import { useWorkspace } from "@/contexts/workspace-context";
import { buildWhatsAppOrderUrl } from "@/lib/whatsapp";

type ApiStatus = "pending" | "processing" | "ready" | "collected" | "delivered" | "cancelled";

type Branch = {
  id: string;
  name: string;
  status: "active" | "inactive";
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  code?: string | null;
};

type Service = {
  id: string;
  name: string;
  category: string;
  unit: "item" | "kg" | "load" | "pair" | "set" | "seat" | "sq_ft";
  unit_price: number;
  is_active: boolean;
};

type OrderItem = {
  id: string;
  service_id: string;
  service_name: string;
  category: string;
  unit: string;
  quantity: number;
  unit_price: number;
  line_total: number;
};

type Order = {
  id: string;
  order_number: string;
  business_id: string;
  branch_id: string;
  customer_name: string;
  customer_phone: string;
  status: ApiStatus;
  total_amount: number;
  due_at: string | null;
  notes: string | null;
  created_at: string;
  items: OrderItem[];
};

type BranchesResponse = { branches: Branch[] };
type ServicesResponse = { services: Service[] };

type OrdersResponse = {
  orders: Order[];
  pagination: {
    page: number;
    limit: number;
    total_records: number;
    total_pages: number;
  };
};

type OrderResponse = { order: Order };
type EditableOrderItem = { service_id: string; quantity: string };

const unitDisplayNames: Record<string, string> = {
  item: "item",
  kg: "kg",
  load: "load",
  pair: "pair",
  set: "set",
  seat: "seat",
  sq_ft: "sq. ft.",
};

const statusOptions: { value: ApiStatus; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "processing", label: "Processing" },
  { value: "ready", label: "Ready for collection" },
  { value: "collected", label: "Collected" },
  { value: "delivered", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" },
];

type DisplayOrderStatus =
  "Pending" | "Processing" | "Ready for collection" | "Collected" | "Delivered" | "Cancelled";

const statusLabels: Record<ApiStatus, DisplayOrderStatus> = {
  pending: "Pending",
  processing: "Processing",
  ready: "Ready for collection",
  collected: "Collected",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

const statusLabel = (status: ApiStatus): DisplayOrderStatus => statusLabels[status];

const dateTime = (value: string | null) => {
  if (!value) return "Not set";

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "Not set"
    : new Intl.DateTimeFormat("en-KE", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
};

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

export function OrdersPage() {
  const { activeBusiness: business } = useWorkspace();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [branchFilter, setBranchFilter] = useState("all");

  const [createOpen, setCreateOpen] = useState(false);
  const [detail, setDetail] = useState<Order | null>(null);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);

  const [editCustomer, setEditCustomer] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editBranchId, setEditBranchId] = useState("");
  const [editDueAt, setEditDueAt] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editItems, setEditItems] = useState<EditableOrderItem[]>([]);
  const [editSaving, setEditSaving] = useState(false);

  const [customer, setCustomer] = useState("");
  const [phone, setPhone] = useState("");
  const [branchId, setBranchId] = useState("");
  const [createItems, setCreateItems] = useState<EditableOrderItem[]>([
    { service_id: "", quantity: "1" },
  ]);
  const [dueAt, setDueAt] = useState("");
  const [notes, setNotes] = useState("");

  async function loadOrders() {
    setLoading(true);

    try {
      if (!business) {
        setBranches([]);
        setServices([]);
        setOrders([]);
        return;
      }

      const [branchResponse, serviceResponse, orderResponse] = await Promise.all([
        apiClient.get<BranchesResponse>(`/v1/businesses/${business.id}/branches`),
        apiClient.get<ServicesResponse>(`/v1/businesses/${business.id}/services`),
        apiClient.get<OrdersResponse>(
          `/v1/businesses/${business.id}/orders?page=1&limit=100`,
        ),
      ]);

      const activeBranches = (branchResponse.branches ?? []).filter(
        (branch) => branch.status === "active",
      );

      const activeServices = (serviceResponse.services ?? []).filter(
        (service) => service.is_active,
      );

      setBranches(activeBranches);
      setServices(activeServices);
      setOrders(orderResponse.orders ?? []);

      setBranchId((current) => current || activeBranches[0]?.id || "");

      setCreateItems([
        {
          service_id: activeServices[0]?.id ?? "",
          quantity: "1",
        },
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load orders.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOrders();
  }, [business?.id]);

  const filtered = useMemo(
    () =>
      orders.filter((order) => {
        const branchName = branches.find((branch) => branch.id === order.branch_id)?.name ?? "";

        const matchesQuery =
          `${order.order_number} ${order.customer_name} ${order.customer_phone} ${branchName}`
            .toLowerCase()
            .includes(query.toLowerCase());

        return (
          matchesQuery &&
          (statusFilter === "all" || order.status === statusFilter) &&
          (branchFilter === "all" || order.branch_id === branchFilter)
        );
      }),
    [orders, branches, query, statusFilter, branchFilter],
  );

  const activeCount = orders.filter((order) =>
    ["pending", "processing"].includes(order.status),
  ).length;

  const readyCount = orders.filter((order) => order.status === "ready").length;

  const completedCount = orders.filter((order) =>
    ["collected", "delivered"].includes(order.status),
  ).length;

  const calculatedTotal = createItems.reduce((total, item) => {
    const service = services.find((entry) => entry.id === item.service_id);

    const amount = Number(item.quantity);

    return total + (service && Number.isFinite(amount) ? service.unit_price * amount : 0);
  }, 0);

  function resetForm() {
    setCustomer("");
    setPhone("");

    setCreateItems([
      {
        service_id: services[0]?.id ?? "",
        quantity: "1",
      },
    ]);

    setDueAt("");
    setNotes("");
    setBranchId(branches[0]?.id ?? "");
  }

  async function createOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!business || !branchId || createItems.length === 0) {
      toast.error("Select an active branch and at least one service.");
      return;
    }

    if (createItems.length > 50) {
      toast.error("An order cannot contain more than 50 service items.");
      return;
    }

    const items = createItems.map((item) => ({
      service_id: item.service_id,
      quantity: Number(item.quantity),
    }));

    if (
      items.some(
        (item) =>
          !item.service_id ||
          !Number.isFinite(item.quantity) ||
          item.quantity <= 0 ||
          item.quantity > 100000 ||
          Math.abs(item.quantity * 100 - Math.round(item.quantity * 100)) >= 1e-8,
      )
    ) {
      toast.error("Enter valid quantities with up to two decimal places.");
      return;
    }

    setSaving(true);

    try {
      const response = await apiClient.post<OrderResponse>(`/v1/businesses/${business.id}/orders`, {
        branch_id: branchId,
        customer_name: customer.trim(),
        customer_phone: phone.trim(),
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        notes: notes.trim() || null,
        items,
      });

      setOrders((current) => [response.order, ...current]);
      setCreateOpen(false);
      resetForm();

      toast.success(`Order ${response.order.order_number} created.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to create order.");
    } finally {
      setSaving(false);
    }
  }

  async function updateStatus(order: Order, status: ApiStatus) {
    if (!business || status === order.status) return;

    setUpdatingOrderId(order.id);

    try {
      const response = await apiClient.patch<OrderResponse>(
        `/v1/businesses/${business.id}/orders/${order.id}/status`,
        { status },
      );

      setOrders((current) =>
        current.map((item) =>
          item.id === order.id ? { ...item, ...response.order, items: item.items } : item,
        ),
      );

      setDetail((current) =>
        current?.id === order.id
          ? { ...current, ...response.order, items: current.items }
          : current,
      );

      toast.success(`${order.order_number} updated to ${statusLabel(status)}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update order status.");
    } finally {
      setUpdatingOrderId(null);
    }
  }

  function openWhatsAppUpdate(order: Order) {
    const url = buildWhatsAppOrderUrl({
      phone: order.customer_phone,
      customerName: order.customer_name,
      orderNumber: order.order_number,
      businessName: business?.name ?? "LaundryFlow",
      status: order.status,
    });

    if (!url) {
      toast.error("This order does not have a valid WhatsApp phone number.");
      return;
    }

    window.open(url, "_blank", "noopener,noreferrer");
  }

  function openEditOrder(order: Order) {
    setDetail(null);
    setEditingOrder(order);
    setEditCustomer(order.customer_name);
    setEditPhone(order.customer_phone);
    setEditBranchId(order.branch_id);

    setEditDueAt(
      order.due_at
        ? new Date(
            new Date(order.due_at).getTime() - new Date(order.due_at).getTimezoneOffset() * 60000,
          )
            .toISOString()
            .slice(0, 16)
        : "",
    );

    setEditNotes(order.notes ?? "");

    setEditItems(
      order.items.map((item) => ({
        service_id: item.service_id,
        quantity: String(item.quantity),
      })),
    );
  }

  function updateEditItem(index: number, field: keyof EditableOrderItem, value: string) {
    setEditItems((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, [field]: value } : item)),
    );
  }

  async function saveOrderEdits(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!business || !editingOrder || !editBranchId || editItems.length === 0) {
      return;
    }

    if (editItems.length > 50) {
      toast.error("An order cannot contain more than 50 service items.");
      return;
    }

    const items = editItems.map((item) => ({
      service_id: item.service_id,
      quantity: Number(item.quantity),
    }));

    if (
      items.some(
        (item) =>
          !item.service_id ||
          !Number.isFinite(item.quantity) ||
          item.quantity <= 0 ||
          item.quantity > 100000 ||
          Math.abs(item.quantity * 100 - Math.round(item.quantity * 100)) >= 1e-8,
      )
    ) {
      toast.error("Check each service and quantity. Quantities support up to two decimal places.");
      return;
    }

    setEditSaving(true);

    try {
      const response = await apiClient.patch<OrderResponse>(
        `/v1/businesses/${business.id}/orders/${editingOrder.id}`,
        {
          branch_id: editBranchId,
          customer_name: editCustomer.trim(),
          customer_phone: editPhone.trim(),
          due_at: editDueAt ? new Date(editDueAt).toISOString() : null,
          notes: editNotes.trim() || null,
          items,
        },
      );

      setOrders((current) =>
        current.map((item) => (item.id === editingOrder.id ? response.order : item)),
      );

      setEditingOrder(null);

      toast.success(`Order ${response.order.order_number} updated.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update order.");
    } finally {
      setEditSaving(false);
    }
  }

  function exportOrders() {
    const headers = [
      "Order number",
      "Customer",
      "Phone",
      "Branch",
      "Status",
      "Total (KES)",
      "Created at",
    ];

    const rows = filtered.map((order) => [
      order.order_number,
      order.customer_name,
      order.customer_phone,
      branches.find((branch) => branch.id === order.branch_id)?.name ?? "",
      statusLabel(order.status),
      String(order.total_amount),
      order.created_at,
    ]);

    const csv = [headers, ...rows]
      .map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(","))
      .join("\n");

    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));

    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "laundryflow-orders.csv";
    anchor.click();

    URL.revokeObjectURL(url);
  }

  return (
    <AppShell>
      <PageHeading
        eyebrow="Laundry operations"
        title="Orders"
        description="Create, track, and update laundry orders across your branches."
        action={
          <>
            <Button
              variant="outline"
              className="h-9"
              onClick={exportOrders}
              disabled={loading || filtered.length === 0}
            >
              <Download className="size-4" /> Export
            </Button>

            <Button
              className="h-9"
              onClick={() => setCreateOpen(true)}
              disabled={!business || loading || branches.length === 0 || services.length === 0}
            >
              <Plus className="size-4" /> New order
            </Button>
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Orders loaded", value: orders.length, icon: ClipboardList },
          { label: "In progress", value: activeCount, icon: Shirt },
          { label: "Ready", value: readyCount, icon: Check },
          { label: "Completed", value: completedCount, icon: CalendarDays },
        ].map(({ label, value, icon: Icon }) => (
          <div
            key={label}
            className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-3.5 sm:px-4"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-md bg-secondary text-primary">
              <Icon className="size-4" />
            </span>

            <div className="min-w-0">
              <p className="text-lg font-semibold leading-5 tabular-nums">
                {loading ? "—" : value}
              </p>
              <p className="mt-1 truncate text-[10px] text-muted-foreground sm:text-xs">{label}</p>
            </div>
          </div>
        ))}
      </div>

      <section className="overflow-hidden rounded-lg border border-border bg-card shadow-[0_1px_2px_0_var(--color-border)]">
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            <h2 className="text-sm font-semibold">All orders</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {filtered.length} orders in this view
            </p>
          </div>

          <div className="flex flex-col gap-2 min-[480px]:flex-row">
            <label className="relative flex-1 min-[480px]:w-56">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search orders"
                placeholder="Search order or customer"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="h-9 pl-9 text-xs"
              />
            </label>

            <label className="relative">
              <SlidersHorizontal className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <select
                aria-label="Filter by order status"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
                className="h-9 w-full appearance-none rounded-md border border-input bg-background pl-9 pr-8 text-xs outline-none focus:ring-2 focus:ring-ring min-[480px]:w-44"
              >
                <option value="all">All statuses</option>
                {statusOptions.map((status) => (
                  <option key={status.value} value={status.value}>
                    {status.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            </label>

            <select
              aria-label="Filter by branch"
              value={branchFilter}
              onChange={(event) => setBranchFilter(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-xs outline-none focus:ring-2 focus:ring-ring min-[480px]:w-44"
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
            <Loader2 className="size-4 animate-spin" /> Loading orders...
          </div>
        ) : !business ? (
          <EmptyState
            title="No business found"
            message="Your account is not linked to an active business."
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            title={orders.length === 0 ? "No orders yet" : "No matching orders"}
            message={
              orders.length === 0
                ? "Create your first order using an active branch and service."
                : "Try another customer, order number, branch, or status."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1050px] text-left">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <th className="px-5 py-3">Order</th>
                  <th className="px-3 py-3">Customer</th>
                  <th className="px-3 py-3">Service</th>
                  <th className="px-3 py-3">Branch</th>
                  <th className="px-3 py-3">Due</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3 text-right">Amount</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>

              <tbody>
                {filtered.map((order) => (
                  <tr
                    key={order.id}
                    className="border-b border-border last:border-0 hover:bg-muted/30"
                  >
                    <td className="whitespace-nowrap px-5 py-3.5 text-xs font-semibold text-primary">
                      {order.order_number}
                    </td>

                    <td className="px-3 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <AvatarInitials
                          name={order.customer_name}
                          initials={initials(order.customer_name)}
                          className="size-8 text-[9px]"
                        />

                        <div>
                          <p className="whitespace-nowrap text-xs font-medium">
                            {order.customer_name}
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            {order.customer_phone}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="max-w-[320px] px-3 py-3.5 align-top">
                      <div className="flex max-w-[300px] flex-col gap-1.5">
                        {order.items.length ? (
                          order.items.map((item) => (
                            <div
                              key={item.id}
                              className="rounded-md bg-muted/50 px-2 py-1.5 text-xs leading-4"
                            >
                              <p className="font-medium text-foreground">{item.service_name}</p>
                              <p className="mt-0.5 text-[10px] text-muted-foreground">
                                {item.category || "General Laundry"} · {item.quantity}{" "}
                                {unitDisplayNames[item.unit] ?? item.unit}
                              </p>
                            </div>
                          ))
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-3 py-3.5 text-xs text-muted-foreground">
                      {branches.find((branch) => branch.id === order.branch_id)?.name ?? "—"}
                    </td>

                    <td className="whitespace-nowrap px-3 py-3.5 text-xs text-muted-foreground">
                      {dateTime(order.due_at)}
                    </td>

                    <td className="px-3 py-3.5 align-top">
                      <select
                        aria-label={`Update status for ${order.order_number}`}
                        value={order.status}
                        disabled={updatingOrderId === order.id}
                        onChange={(event) =>
                          void updateStatus(order, event.target.value as ApiStatus)
                        }
                        className="h-8 w-[150px] max-w-full cursor-pointer rounded-md border border-input bg-background px-2 text-[11px] font-medium outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
                      >
                        {statusOptions.map((status) => (
                          <option key={status.value} value={status.value}>
                            {status.label}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="whitespace-nowrap px-3 py-3.5 text-right text-xs font-semibold">
                      {formatKES(Number(order.total_amount))}
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`View details for ${order.order_number}`}
                        onClick={() => setDetail(order)}
                        className="size-8 text-muted-foreground"
                      >
                        <Eye className="size-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-border px-4 py-3 text-[11px] text-muted-foreground sm:px-5">
          <span>
            Showing {filtered.length ? 1 : 0}–{filtered.length} of {orders.length} loaded orders
          </span>
          <span>Latest 100 orders</span>
        </div>
      </section>

      {/* Create order dialog */}
      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) resetForm();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create an order</DialogTitle>
            <DialogDescription>
              Choose an active branch and add one or more services. The server calculates the final
              price.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={createOrder} className="space-y-4">
            <label className="block space-y-1.5 text-xs font-medium">
              Customer name
              <Input
                required
                minLength={2}
                maxLength={150}
                autoFocus
                value={customer}
                onChange={(event) => setCustomer(event.target.value)}
                placeholder="e.g. Grace Wanjiku"
              />
            </label>

            <label className="block space-y-1.5 text-xs font-medium">
              Customer phone
              <Input
                required
                minLength={3}
                maxLength={30}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder="+2547..."
              />
            </label>

            <label className="block space-y-1.5 text-xs font-medium">
              Branch
              <select
                required
                value={branchId}
                onChange={(event) => setBranchId(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold">Services and quantities</p>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!services.length || createItems.length >= 50}
                  onClick={() =>
                    setCreateItems((current) => [
                      ...current,
                      {
                        service_id: services[0]?.id ?? "",
                        quantity: "1",
                      },
                    ])
                  }
                >
                  <Plus className="size-3.5" /> Add service
                </Button>
              </div>

              {createItems.map((item, index) => (
                <div
                  key={index}
                  className="grid grid-cols-[minmax(0,1fr)_100px_36px] items-end gap-2"
                >
                  <label className="min-w-0 space-y-1.5 text-xs font-medium">
                    Service
                    <select
                      required
                      value={item.service_id}
                      onChange={(event) =>
                        setCreateItems((current) =>
                          current.map((entry, itemIndex) =>
                            itemIndex === index
                              ? { ...entry, service_id: event.target.value }
                              : entry,
                          ),
                        )
                      }
                      className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="">Select service</option>
                      {services.map((service) => (
                        <option key={service.id} value={service.id}>
                          {service.category} · {service.name} · {formatKES(service.unit_price)}/
                          {unitDisplayNames[service.unit] ?? service.unit}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1.5 text-xs font-medium">
                    Quantity
                    <Input
                      required
                      type="number"
                      min="0.01"
                      max="100000"
                      step="0.01"
                      value={item.quantity}
                      onChange={(event) =>
                        setCreateItems((current) =>
                          current.map((entry, itemIndex) =>
                            itemIndex === index
                              ? { ...entry, quantity: event.target.value }
                              : entry,
                          ),
                        )
                      }
                    />
                  </label>

                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove service ${index + 1}`}
                    disabled={createItems.length === 1}
                    onClick={() =>
                      setCreateItems((current) =>
                        current.filter((_, itemIndex) => itemIndex !== index),
                      )
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}

              <div className="rounded-md bg-muted/40 px-3 py-2.5 text-xs">
                <div className="flex justify-between text-muted-foreground">
                  <span>{createItems.length} service item(s)</span>
                  <span>Estimated total</span>
                </div>

                <p className="mt-1 text-right text-base font-semibold">
                  {formatKES(Number.isFinite(calculatedTotal) ? calculatedTotal : 0)}
                </p>

                <p className="mt-1 text-[10px] text-muted-foreground">
                  Final amount is calculated using the current service prices on the server.
                </p>
              </div>
            </div>

            <label className="block space-y-1.5 text-xs font-medium">
              Due date (optional)
              <Input
                type="datetime-local"
                value={dueAt}
                onChange={(event) => setDueAt(event.target.value)}
              />
            </label>

            <label className="block space-y-1.5 text-xs font-medium">
              Notes (optional)
              <Input
                maxLength={1000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Special instructions"
              />
            </label>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>

              <Button type="submit" disabled={saving || !branches.length || !services.length}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                Create order
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Order details and receipt dialog */}
      <Dialog open={detail !== null} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent>
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle>Order {detail.order_number}</DialogTitle>
                <DialogDescription>
                  Order details ·{" "}
                  {branches.find((branch) => branch.id === detail.branch_id)?.name ?? "Branch"}
                </DialogDescription>
              </DialogHeader>

              <section
                id="order-receipt"
                className="space-y-5 rounded-md border border-border p-5 text-sm"
              >
                <header className="text-center">
                  <h2 className="text-xl font-bold">{business?.name ?? "LaundryFlow"}</h2>

                  <p className="text-sm font-medium">
                    {branches.find((branch) => branch.id === detail.branch_id)?.name ?? "Branch"}
                  </p>

                  {business?.address && (
                    <p className="text-xs text-muted-foreground">{business.address}</p>
                  )}

                  {branches.find((branch) => branch.id === detail.branch_id)?.address && (
                    <p className="text-xs text-muted-foreground">
                      {branches.find((branch) => branch.id === detail.branch_id)?.address}
                    </p>
                  )}

                  {(branches.find((branch) => branch.id === detail.branch_id)?.phone ||
                    business?.phone) && (
                    <p className="text-xs text-muted-foreground">
                      Tel:{" "}
                      {branches.find((branch) => branch.id === detail.branch_id)?.phone ??
                        business?.phone}
                    </p>
                  )}

                  {business?.email && (
                    <p className="text-xs text-muted-foreground">{business.email}</p>
                  )}

                  <p className="mt-3 text-xs font-semibold uppercase tracking-widest">
                    Customer receipt
                  </p>
                </header>

                <div className="grid grid-cols-2 gap-3 border-y border-dashed py-3 text-xs">
                  <div>
                    <span className="text-muted-foreground">Order</span>
                    <p className="font-semibold">{detail.order_number}</p>
                  </div>

                  <div>
                    <span className="text-muted-foreground">Date</span>
                    <p className="font-semibold">{dateTime(detail.created_at)}</p>
                  </div>

                  <div>
                    <span className="text-muted-foreground">Customer</span>
                    <p className="font-semibold">{detail.customer_name}</p>
                  </div>

                  <div>
                    <span className="text-muted-foreground">Phone</span>
                    <p className="font-semibold">{detail.customer_phone}</p>
                  </div>

                  <div>
                    <span className="text-muted-foreground">Due</span>
                    <p className="font-semibold">{dateTime(detail.due_at)}</p>
                  </div>

                  <div>
                    <span className="text-muted-foreground">Status</span>
                    <p className="font-semibold">{statusLabel(detail.status)}</p>
                  </div>
                </div>

                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b">
                      <th className="py-2">Service</th>
                      <th className="py-2 text-right">Qty</th>
                      <th className="py-2 text-right">Unit price</th>
                      <th className="py-2 text-right">Amount</th>
                    </tr>
                  </thead>

                  <tbody>
                    {detail.items.map((item) => (
                      <tr key={item.id} className="border-b border-dashed">
                        <td className="py-2">
                          {item.service_name}
                          <span className="block text-muted-foreground">
                            {item.category || "General Laundry"} ·{" "}
                            {unitDisplayNames[item.unit] ?? item.unit}
                          </span>
                        </td>

                        <td className="py-2 text-right">{item.quantity}</td>

                        <td className="py-2 text-right">{formatKES(Number(item.unit_price))}</td>

                        <td className="py-2 text-right font-medium">
                          {formatKES(Number(item.line_total))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="flex justify-end border-t pt-3">
                  <div className="text-right">
                    <p className="text-xs text-muted-foreground">Total</p>
                    <p className="text-xl font-bold">{formatKES(Number(detail.total_amount))}</p>
                  </div>
                </div>

                {detail.notes && (
                  <div className="border-t border-dashed pt-3 text-xs">
                    <p className="font-semibold">Notes</p>
                    <p>{detail.notes}</p>
                  </div>
                )}

                <footer className="pt-3 text-center text-xs text-muted-foreground">
                  Thank you for choosing us.
                </footer>
              </section>

              <p className="text-xs text-muted-foreground">
                WhatsApp opens with a prepared status update. Review and send it manually, and
                only contact customers who have agreed to receive WhatsApp messages.
              </p>

              <DialogFooter className="sm:justify-between">
                <div className="flex flex-wrap gap-2">
                  {!["collected", "delivered", "cancelled"].includes(detail.status) && (
                    <Button variant="outline" onClick={() => openEditOrder(detail)}>
                      <Pencil className="size-4" /> Edit order
                    </Button>
                  )}

                  <Button variant="outline" onClick={() => openWhatsAppUpdate(detail)}>
                    <MessageCircle className="size-4" />
                    {detail.status === "ready" ? "Notify customer" : "WhatsApp update"}
                  </Button>
                </div>

                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => window.print()}>
                    <Printer className="size-4" /> Print
                  </Button>

                  <Button onClick={() => setDetail(null)}>Done</Button>
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit order dialog */}
      <Dialog
        open={editingOrder !== null}
        onOpenChange={(open) => {
          if (!open && !editSaving) setEditingOrder(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          {editingOrder && (
            <>
              <DialogHeader>
                <DialogTitle>Edit order {editingOrder.order_number}</DialogTitle>

                <DialogDescription>
                  Correct order details and service quantities. Prices are recalculated using the
                  current service catalogue.
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={saveOrderEdits} className="space-y-4">
                <label className="block space-y-1.5 text-xs font-medium">
                  Customer name
                  <Input
                    required
                    minLength={2}
                    maxLength={150}
                    value={editCustomer}
                    onChange={(event) => setEditCustomer(event.target.value)}
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium">
                  Customer phone
                  <Input
                    required
                    minLength={3}
                    maxLength={30}
                    value={editPhone}
                    onChange={(event) => setEditPhone(event.target.value)}
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium">
                  Branch
                  <select
                    required
                    value={editBranchId}
                    onChange={(event) => setEditBranchId(event.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold">Services and quantities</p>

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setEditItems((current) => [
                          ...current,
                          {
                            service_id: services[0]?.id ?? "",
                            quantity: "1",
                          },
                        ])
                      }
                      disabled={!services.length || editItems.length >= 50}
                    >
                      <Plus className="size-3.5" /> Add service
                    </Button>
                  </div>

                  {editItems.map((item, index) => (
                    <div
                      key={index}
                      className="grid grid-cols-[minmax(0,1fr)_100px_36px] items-end gap-2"
                    >
                      <label className="min-w-0 space-y-1.5 text-xs font-medium">
                        Service
                        <select
                          required
                          value={item.service_id}
                          onChange={(event) =>
                            updateEditItem(index, "service_id", event.target.value)
                          }
                          className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs"
                        >
                          <option value="">Select service</option>

                          {services.map((service) => (
                            <option key={service.id} value={service.id}>
                              {service.category} · {service.name} · {formatKES(service.unit_price)}/
                              {unitDisplayNames[service.unit] ?? service.unit}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1.5 text-xs font-medium">
                        Quantity
                        <Input
                          required
                          type="number"
                          min="0.01"
                          max="100000"
                          step="0.01"
                          value={item.quantity}
                          onChange={(event) =>
                            updateEditItem(index, "quantity", event.target.value)
                          }
                        />
                      </label>

                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label="Remove service"
                        disabled={editItems.length === 1}
                        onClick={() =>
                          setEditItems((current) =>
                            current.filter((_, itemIndex) => itemIndex !== index),
                          )
                        }
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  ))}

                  <div className="rounded-md bg-muted/40 px-3 py-2 text-right">
                    <p className="text-[10px] text-muted-foreground">Estimated revised total</p>

                    <p className="text-base font-semibold">
                      {formatKES(
                        editItems.reduce((total, item) => {
                          const service = services.find((entry) => entry.id === item.service_id);

                          const amount = Number(item.quantity);

                          return (
                            total +
                            (service && Number.isFinite(amount) ? service.unit_price * amount : 0)
                          );
                        }, 0),
                      )}
                    </p>
                  </div>
                </div>

                <label className="block space-y-1.5 text-xs font-medium">
                  Due date (optional)
                  <Input
                    type="datetime-local"
                    value={editDueAt}
                    onChange={(event) => setEditDueAt(event.target.value)}
                  />
                </label>

                <label className="block space-y-1.5 text-xs font-medium">
                  Notes (optional)
                  <Input
                    maxLength={1000}
                    value={editNotes}
                    onChange={(event) => setEditNotes(event.target.value)}
                  />
                </label>

                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditingOrder(null)}
                    disabled={editSaving}
                  >
                    Cancel
                  </Button>

                  <Button type="submit" disabled={editSaving || !editItems.length}>
                    {editSaving && <Loader2 className="size-4 animate-spin" />}
                    Save changes
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
