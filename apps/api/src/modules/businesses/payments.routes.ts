import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

const businessParamsSchema = z.object({
  businessId: z.string().uuid(),
});

const createPaymentSchema = z.object({
  order_id: z.string().uuid(),
  amount: z.number().finite().positive().max(100000000).refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
    { message: "Payment amount can have at most two decimal places." },
  ),
  method: z.enum(["cash", "mpesa", "card", "bank_transfer", "other"]),
  reference: z.string().trim().max(120).nullable().optional(),
});

const listQuerySchema = z.object({
  branch_id: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

async function getMembership(request: FastifyRequest, businessId: string) {
  if (!request.supabase || !request.user) {
    return { membership: null, error: null };
  }

  const { data: membership, error } = await request.supabase
    .from("business_members")
    .select("role")
    .eq("business_id", businessId)
    .eq("user_id", request.user.id)
    .eq("status", "active")
    .maybeSingle();

  return { membership, error };
}

export async function paymentRoutes(app: FastifyInstance) {
  app.get(
    "/api/v1/businesses/:businessId/payments/summary",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = businessParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ success: false, message: "Invalid business ID." });
      }
      if (!request.supabase || !request.user) {
        return reply.code(401).send({ success: false, message: "Authentication required." });
      }

      const { membership, error: membershipError } = await getMembership(
        request,
        params.data.businessId,
      );
      if (membershipError) {
        request.log.error(membershipError);
        return reply.code(500).send({
          success: false,
          message: "Unable to verify business membership.",
        });
      }
      if (!membership || !["owner", "admin", "manager"].includes(membership.role)) {
        return reply.code(403).send({
          success: false,
          message: "You do not have permission to view business payment summaries.",
        });
      }

      const { data: summary, error } = await request.supabase.rpc(
        "get_laundry_payment_summary",
        { p_business_id: params.data.businessId },
      );
      if (error) {
        request.log.error(error);
        return reply.code(error.code === "42501" ? 403 : 500).send({
          success: false,
          message: error.code === "42501"
            ? error.message
            : "Unable to retrieve payment summary.",
        });
      }

      return { success: true, summary };
    },
  );

  app.get(
    "/api/v1/businesses/:businessId/payments",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = businessParamsSchema.safeParse(request.params);
      const query = listQuerySchema.safeParse(request.query);

      if (!params.success || !query.success) {
        return reply.code(400).send({
          success: false,
          message: "Invalid payment filters or business ID.",
          errors: query.success ? undefined : query.error.issues,
        });
      }

      if (!request.supabase || !request.user) {
        return reply.code(401).send({ success: false, message: "Authentication required." });
      }

      const { membership, error: membershipError } = await getMembership(
        request,
        params.data.businessId,
      );

      if (membershipError) {
        request.log.error(membershipError);
        return reply.code(500).send({
          success: false,
          message: "Unable to verify business membership.",
        });
      }

      if (!membership || !["owner", "admin", "manager"].includes(membership.role)) {
        return reply.code(403).send({
          success: false,
          message: "You do not have permission to view business payments.",
        });
      }

      const { branch_id, page, limit } = query.data;
      let paymentsQuery = request.supabase
        .from("laundry_payments")
        .select(
          "id, order_id, branch_id, customer_name, amount, method, reference, status, paid_at, created_by",
          { count: "exact" },
        )
        .eq("business_id", params.data.businessId)
        .order("paid_at", { ascending: false })
        .range((page - 1) * limit, page * limit - 1);

      if (branch_id) paymentsQuery = paymentsQuery.eq("branch_id", branch_id);

      const { data: payments, error, count } = await paymentsQuery;

      if (error) {
        request.log.error(error);
        return reply.code(500).send({
          success: false,
          message: "Unable to retrieve payment records.",
        });
      }

      const orderIds = [...new Set((payments ?? []).map((payment) => payment.order_id).filter(
        (orderId): orderId is string => Boolean(orderId),
      ))];
      let orderDetails: { id: string; order_number: string; customer_name: string }[] = [];
      if (orderIds.length > 0) {
        const { data, error: ordersError } = await request.supabase
          .from("laundry_orders")
          .select("id, order_number, customer_name")
          .eq("business_id", params.data.businessId)
          .in("id", orderIds);
        if (ordersError) {
          request.log.error(ordersError);
          return reply.code(500).send({
            success: false,
            message: "Unable to retrieve payment order details.",
          });
        }
        orderDetails = data ?? [];
      }

      return {
        success: true,
        payments: (payments ?? []).map((payment) => ({
          ...payment,
          order_number: orderDetails.find((order) => order.id === payment.order_id)?.order_number ?? null,
          order_customer_name: orderDetails.find((order) => order.id === payment.order_id)?.customer_name ?? null,
        })),
        pagination: {
          page,
          limit,
          total_records: count ?? 0,
          total_pages: Math.ceil((count ?? 0) / limit),
        },
      };
    },
  );

  app.post(
    "/api/v1/businesses/:businessId/payments",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = businessParamsSchema.safeParse(request.params);
      const validation = createPaymentSchema.safeParse(request.body);

      if (!params.success || !validation.success) {
        return reply.code(400).send({
          success: false,
          message: "Invalid payment information.",
          errors: validation.success ? undefined : validation.error.issues,
        });
      }

      if (!request.supabase || !request.user) {
        return reply.code(401).send({ success: false, message: "Authentication required." });
      }

      const { membership, error: membershipError } = await getMembership(
        request,
        params.data.businessId,
      );

      if (membershipError) {
        request.log.error(membershipError);
        return reply.code(500).send({
          success: false,
          message: "Unable to verify business membership.",
        });
      }

      if (!membership || !["owner", "admin", "manager"].includes(membership.role)) {
        return reply.code(403).send({
          success: false,
          message: "Only business owners, admins, and managers can record payments.",
        });
      }

      const { data: paymentId, error: paymentError } = await request.supabase.rpc(
        "record_laundry_payment",
        {
          p_business_id: params.data.businessId,
          p_order_id: validation.data.order_id,
          p_amount: validation.data.amount,
          p_method: validation.data.method,
          p_reference: validation.data.reference ?? null,
        },
      );

      if (paymentError) {
        request.log.error(paymentError);

        if (paymentError.code === "42501") {
          return reply.code(403).send({ success: false, message: paymentError.message });
        }

        if (paymentError.code === "P0002") {
          return reply.code(404).send({ success: false, message: "Order not found." });
        }

        if (["22023", "22P02", "23503", "23514"].includes(paymentError.code ?? "")) {
          return reply.code(400).send({ success: false, message: paymentError.message });
        }

        return reply.code(500).send({
          success: false,
          message: "Unable to record payment.",
        });
      }

      const { data: payment, error: fetchError } = await request.supabase
        .from("laundry_payments")
        .select("id, order_id, branch_id, customer_name, amount, method, reference, status, paid_at, created_by")
        .eq("id", paymentId)
        .eq("business_id", params.data.businessId)
        .single();

      if (fetchError || !payment) {
        request.log.error(fetchError);
        return reply.code(500).send({
          success: false,
          message: "Payment was recorded but could not be retrieved.",
        });
      }

      return reply.code(201).send({
        success: true,
        message: "Payment recorded successfully.",
        payment,
      });
    },
  );
}
