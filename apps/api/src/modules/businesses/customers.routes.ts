import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

const businessParamsSchema = z.object({ businessId: z.string().uuid() });
const customerParamsSchema = businessParamsSchema.extend({ customerId: z.string().uuid() });
const listQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const createCustomerSchema = z.object({
  full_name: z.string().trim().min(2).max(150),
  phone: z.string().trim().min(3).max(30),
  email: z.string().trim().email().max(254).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});
const updateCustomerSchema = z.object({
  full_name: z.string().trim().min(2).max(150).optional(),
  phone: z.string().trim().min(3).max(30).optional(),
  email: z.string().trim().email().max(254).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
}).refine((value) => Object.keys(value).length > 0, {
  message: "At least one customer field must be provided.",
});

type OrderRow = {
  id: string;
  customer_id: string | null;
  order_number: string;
  status: string;
  total_amount: number | string;
  created_at: string;
  branch_id: string;
};
type PaymentRow = { order_id: string | null; amount: number | string; status: string };

async function getBusinessAccess(request: FastifyRequest, businessId: string) {
  if (!request.supabase || !request.user) {
    return { role: null as string | null, isPlatformAdmin: false, error: null };
  }

  const [membershipResult, adminResult] = await Promise.all([
    request.supabase.from("business_members").select("role")
      .eq("business_id", businessId).eq("user_id", request.user.id)
      .eq("status", "active").maybeSingle(),
    request.supabase.from("platform_admins").select("user_id")
      .eq("user_id", request.user.id).maybeSingle(),
  ]);

  return {
    role: membershipResult.data?.role ?? null,
    isPlatformAdmin: Boolean(adminResult.data),
    error: membershipResult.error || adminResult.error,
  };
}

async function loadCustomerStats(
  request: FastifyRequest,
  businessId: string,
  customerIds: string[],
) {
  const stats = new Map<string, {
    total_orders: number;
    total_order_value: number;
    lifetime_spending: number;
    outstanding_balance: number;
  }>();

  if (!request.supabase || customerIds.length === 0) return stats;

  const { data: ordersData, error: ordersError } = await request.supabase
    .from("laundry_orders")
    .select("id, customer_id, order_number, status, total_amount, created_at, branch_id")
    .eq("business_id", businessId)
    .in("customer_id", customerIds)
    .order("created_at", { ascending: false });

  if (ordersError) throw ordersError;
  const orders = (ordersData ?? []) as OrderRow[];
  const orderIds = orders.map((order) => order.id);

  let payments: PaymentRow[] = [];
  if (orderIds.length > 0) {
    const { data, error } = await request.supabase
      .from("laundry_payments")
      .select("order_id, amount, status")
      .eq("business_id", businessId)
      .in("order_id", orderIds);
    if (error) throw error;
    payments = (data ?? []) as PaymentRow[];
  }

  const paidByOrder = new Map<string, number>();
  for (const payment of payments) {
    if (payment.status !== "completed" || !payment.order_id) continue;
    paidByOrder.set(
      payment.order_id,
      (paidByOrder.get(payment.order_id) ?? 0) + Number(payment.amount),
    );
  }

  for (const customerId of customerIds) {
    const customerOrders = orders.filter((order) => order.customer_id === customerId);
    const totalOrderValue = customerOrders.reduce((sum, order) => sum + Number(order.total_amount), 0);
    const lifetimeSpending = customerOrders.reduce(
      (sum, order) => sum + (paidByOrder.get(order.id) ?? 0),
      0,
    );
    const outstandingBalance = customerOrders.reduce((sum, order) => {
      if (order.status === "cancelled") return sum;
      return sum + Math.max(Number(order.total_amount) - (paidByOrder.get(order.id) ?? 0), 0);
    }, 0);

    stats.set(customerId, {
      total_orders: customerOrders.length,
      total_order_value: totalOrderValue,
      lifetime_spending: lifetimeSpending,
      outstanding_balance: outstandingBalance,
    });
  }

  return stats;
}

export async function customerRoutes(app: FastifyInstance) {
  app.get(
    "/api/v1/businesses/:businessId/customers",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = businessParamsSchema.safeParse(request.params);
      const query = listQuerySchema.safeParse(request.query);
      if (!params.success || !query.success) {
        return reply.code(400).send({ success: false, message: "Invalid customer filters or business ID." });
      }
      if (!request.supabase || !request.user) {
        return reply.code(401).send({ success: false, message: "Authentication required." });
      }

      const access = await getBusinessAccess(request, params.data.businessId);
      if (access.error) {
        request.log.error(access.error);
        return reply.code(500).send({ success: false, message: "Unable to verify business access." });
      }
      if (!access.isPlatformAdmin && !access.role) {
        return reply.code(403).send({ success: false, message: "You do not have access to this business." });
      }

      const { search, page, limit } = query.data;
      let customersQuery = request.supabase
        .from("laundry_customers")
        .select("id, business_id, full_name, phone, email, notes, created_at, updated_at", { count: "exact" })
        .eq("business_id", params.data.businessId)
        .order("full_name", { ascending: true })
        .range((page - 1) * limit, page * limit - 1);

      if (search) {
        const safeSearch = search.replace(/[,%()]/g, " ").trim();
        if (safeSearch) customersQuery = customersQuery.or(
          `full_name.ilike.%${safeSearch}%,phone.ilike.%${safeSearch}%`,
        );
      }

      const { data: customers, error, count } = await customersQuery;
      if (error) {
        request.log.error(error);
        return reply.code(500).send({ success: false, message: "Unable to retrieve customers." });
      }

      try {
        const stats = await loadCustomerStats(
          request,
          params.data.businessId,
          (customers ?? []).map((customer) => customer.id),
        );
        return {
          success: true,
          customers: (customers ?? []).map((customer) => ({
            ...customer,
            ...(stats.get(customer.id) ?? {
              total_orders: 0, total_order_value: 0, lifetime_spending: 0, outstanding_balance: 0,
            }),
          })),
          pagination: {
            page, limit, total_records: count ?? 0,
            total_pages: Math.ceil((count ?? 0) / limit),
          },
        };
      } catch (statsError) {
        request.log.error(statsError);
        return reply.code(500).send({ success: false, message: "Unable to calculate customer account summaries." });
      }
    },
  );

  app.get(
    "/api/v1/businesses/:businessId/customers/:customerId",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = customerParamsSchema.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ success: false, message: "Invalid customer or business ID." });
      if (!request.supabase || !request.user) return reply.code(401).send({ success: false, message: "Authentication required." });

      const access = await getBusinessAccess(request, params.data.businessId);
      if (access.error) {
        request.log.error(access.error);
        return reply.code(500).send({ success: false, message: "Unable to verify business access." });
      }
      if (!access.isPlatformAdmin && !access.role) return reply.code(403).send({ success: false, message: "You do not have access to this business." });

      const { data: customer, error } = await request.supabase
        .from("laundry_customers").select("id, business_id, full_name, phone, email, notes, created_at, updated_at")
        .eq("id", params.data.customerId).eq("business_id", params.data.businessId).maybeSingle();
      if (error) {
        request.log.error(error);
        return reply.code(500).send({ success: false, message: "Unable to retrieve customer." });
      }
      if (!customer) return reply.code(404).send({ success: false, message: "Customer not found or branch access denied." });

      const { data: orders, error: ordersError } = await request.supabase
        .from("laundry_orders")
        .select("id, order_number, branch_id, status, total_amount, due_at, created_at")
        .eq("business_id", params.data.businessId).eq("customer_id", customer.id)
        .order("created_at", { ascending: false });
      if (ordersError) {
        request.log.error(ordersError);
        return reply.code(500).send({ success: false, message: "Unable to retrieve customer order history." });
      }

      const orderIds = (orders ?? []).map((order) => order.id);
      let payments: PaymentRow[] = [];
      if (orderIds.length > 0) {
        const { data, error: paymentsError } = await request.supabase
          .from("laundry_payments").select("order_id, amount, method, status, paid_at, reference")
          .eq("business_id", params.data.businessId).in("order_id", orderIds);
        if (paymentsError) {
          request.log.error(paymentsError);
          return reply.code(500).send({ success: false, message: "Unable to retrieve customer payment history." });
        }
        payments = (data ?? []) as PaymentRow[];
      }

      const paidByOrder = new Map<string, number>();
      for (const payment of payments) {
        if (payment.status === "completed" && payment.order_id) {
          paidByOrder.set(payment.order_id, (paidByOrder.get(payment.order_id) ?? 0) + Number(payment.amount));
        }
      }
      const orderHistory = (orders ?? []).map((order) => ({
        ...order,
        paid_amount: paidByOrder.get(order.id) ?? 0,
        outstanding_amount: order.status === "cancelled"
          ? 0
          : Math.max(Number(order.total_amount) - (paidByOrder.get(order.id) ?? 0), 0),
      }));
      const totalPaid = [...paidByOrder.values()].reduce((sum, amount) => sum + amount, 0);
      const totalOrderValue = orderHistory.reduce((sum, order) => sum + Number(order.total_amount), 0);
      const outstanding = orderHistory.reduce((sum, order) => sum + order.outstanding_amount, 0);

      return {
        success: true,
        customer: {
          ...customer,
          total_orders: orderHistory.length,
          total_order_value: totalOrderValue,
          lifetime_spending: totalPaid,
          outstanding_balance: outstanding,
        },
        orders: orderHistory,
      };
    },
  );

  app.post(
    "/api/v1/businesses/:businessId/customers",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = businessParamsSchema.safeParse(request.params);
      const body = createCustomerSchema.safeParse(request.body);
      if (!params.success || !body.success) return reply.code(400).send({ success: false, message: "Invalid customer information." });
      if (!request.supabase || !request.user) return reply.code(401).send({ success: false, message: "Authentication required." });

      const access = await getBusinessAccess(request, params.data.businessId);
      if (access.error) {
        request.log.error(access.error);
        return reply.code(500).send({ success: false, message: "Unable to verify business access." });
      }
      if (!["owner", "admin"].includes(access.role ?? "")) {
        return reply.code(403).send({ success: false, message: "Only business owners and admins can create customer records." });
      }

      const phoneNormalized = body.data.phone.replace(/[^0-9]/g, "");
      if (!phoneNormalized) return reply.code(400).send({ success: false, message: "Enter a valid customer phone number." });

      const { data: customer, error } = await request.supabase
        .from("laundry_customers")
        .insert({
          business_id: params.data.businessId,
          full_name: body.data.full_name,
          phone: body.data.phone,
          phone_normalized: phoneNormalized,
          email: body.data.email ?? null,
          notes: body.data.notes ?? null,
        })
        .select("id, business_id, full_name, phone, email, notes, created_at, updated_at")
        .single();
      if (error) {
        if (error.code === "23505") return reply.code(409).send({ success: false, message: "A customer with this phone number already exists in this business." });
        request.log.error(error);
        return reply.code(500).send({ success: false, message: "Unable to create customer." });
      }
      return reply.code(201).send({
        success: true,
        customer: { ...customer, total_orders: 0, total_order_value: 0, lifetime_spending: 0, outstanding_balance: 0 },
      });
    },
  );

  app.patch(
    "/api/v1/businesses/:businessId/customers/:customerId",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = customerParamsSchema.safeParse(request.params);
      const body = updateCustomerSchema.safeParse(request.body);
      if (!params.success || !body.success) return reply.code(400).send({ success: false, message: "Invalid customer information." });
      if (!request.supabase || !request.user) return reply.code(401).send({ success: false, message: "Authentication required." });

      const access = await getBusinessAccess(request, params.data.businessId);
      if (access.error) {
        request.log.error(access.error);
        return reply.code(500).send({ success: false, message: "Unable to verify business access." });
      }
      if (!["owner", "admin"].includes(access.role ?? "")) {
        return reply.code(403).send({ success: false, message: "Only business owners and admins can edit customer records." });
      }

      const { data: existingCustomer, error: existingError } = await request.supabase
        .from("laundry_customers")
        .select("id, full_name, phone, email, notes")
        .eq("id", params.data.customerId)
        .eq("business_id", params.data.businessId)
        .maybeSingle();

      if (existingError) {
        request.log.error(existingError);
        return reply.code(500).send({ success: false, message: "Unable to retrieve customer." });
      }
      if (!existingCustomer) {
        return reply.code(404).send({ success: false, message: "Customer not found." });
      }

      const profile = {
        full_name: body.data.full_name ?? existingCustomer.full_name,
        phone: body.data.phone ?? existingCustomer.phone,
        email: body.data.email === undefined ? existingCustomer.email : body.data.email,
        notes: body.data.notes === undefined ? existingCustomer.notes : body.data.notes,
      };

      const phoneNormalized = profile.phone.replace(/[^0-9]/g, "");
      if (!phoneNormalized) {
        return reply.code(400).send({ success: false, message: "Enter a valid customer phone number." });
      }

      const { error: updateError } = await request.supabase.rpc(
        "update_laundry_customer_profile",
        {
          p_business_id: params.data.businessId,
          p_customer_id: params.data.customerId,
          p_full_name: profile.full_name,
          p_phone: profile.phone,
          p_email: profile.email,
          p_notes: profile.notes,
        },
      );

      if (updateError) {
        if (updateError.code === "23505") {
          return reply.code(409).send({ success: false, message: "A customer with this phone number already exists in this business." });
        }
        if (updateError.code === "42501") {
          return reply.code(403).send({ success: false, message: updateError.message });
        }
        if (updateError.code === "P0002") {
          return reply.code(404).send({ success: false, message: "Customer not found." });
        }
        if (updateError.code === "22023") {
          return reply.code(400).send({ success: false, message: updateError.message });
        }
        request.log.error(updateError);
        return reply.code(500).send({ success: false, message: "Unable to update customer." });
      }

      const { data: customer, error: customerError } = await request.supabase
        .from("laundry_customers")
        .select("id, business_id, full_name, phone, email, notes, created_at, updated_at")
        .eq("id", params.data.customerId)
        .eq("business_id", params.data.businessId)
        .single();

      if (customerError) {
        request.log.error(customerError);
        return reply.code(500).send({ success: false, message: "Customer was updated but could not be retrieved." });
      }

      return { success: true, customer };
    },
  );
}
