import type { FastifyInstance } from "fastify";

async function requirePlatformAdmin(
  request: Parameters<Parameters<FastifyInstance["get"]>[1]>[0],
  reply: Parameters<Parameters<FastifyInstance["get"]>[1]>[1],
) {
  if (!request.supabase || !request.user) {
    await reply.code(401).send({ success: false, message: "Authentication required." });
    return false;
  }
  const { data, error } = await request.supabase
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", request.user.id)
    .maybeSingle();
  if (error) {
    request.log.error(error);
    await reply.code(500).send({ success: false, message: "Unable to verify platform permissions." });
    return false;
  }
  if (!data) {
    await reply.code(403).send({ success: false, message: "Platform administrator access required." });
    return false;
  }
  return true;
}

export async function platformAdminRoutes(app: FastifyInstance) {
  app.get(
    "/api/v1/platform-admin/overview",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      if (!(await requirePlatformAdmin(request, reply))) return;

      const [businesses, members, branches, orders, payments] = await Promise.all([
        request.supabase!.from("businesses").select("id", { count: "exact", head: true }),
        request.supabase!.from("business_members").select("id", { count: "exact", head: true }).eq("status", "active"),
        request.supabase!.from("branches").select("id", { count: "exact", head: true }),
        request.supabase!.from("laundry_orders").select("id", { count: "exact", head: true }),
        request.supabase!.from("laundry_payments").select("amount").eq("status", "completed"),
      ]);
      const errors = [businesses.error, members.error, branches.error, orders.error, payments.error].filter(Boolean);
      if (errors.length) {
        request.log.error(errors);
        return reply.code(500).send({ success: false, message: "Unable to load platform overview." });
      }

      return {
        success: true,
        overview: {
          total_businesses: businesses.count ?? 0,
          active_memberships: members.count ?? 0,
          total_branches: branches.count ?? 0,
          total_orders: orders.count ?? 0,
          total_collected: (payments.data ?? []).reduce((sum, row) => sum + Number(row.amount), 0),
        },
      };
    },
  );

  app.get(
    "/api/v1/platform-admin/businesses",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      if (!(await requirePlatformAdmin(request, reply))) return;

      const { data: businesses, error } = await request.supabase!
        .from("businesses")
        .select("id, name, slug, email, phone, status, created_at")
        .order("created_at", { ascending: false });
      if (error) {
        request.log.error(error);
        return reply.code(500).send({ success: false, message: "Unable to retrieve businesses." });
      }

      const businessIds = (businesses ?? []).map((business) => business.id);
      if (businessIds.length === 0) return { success: true, businesses: [] };

      const [branches, memberships, orders] = await Promise.all([
        request.supabase!.from("branches").select("business_id, id").in("business_id", businessIds),
        request.supabase!.from("business_members").select("business_id, id, role, status").in("business_id", businessIds),
        request.supabase!.from("laundry_orders").select("business_id, id").in("business_id", businessIds),
      ]);
      const relatedErrors = [branches.error, memberships.error, orders.error].filter(Boolean);
      if (relatedErrors.length) {
        request.log.error(relatedErrors);
        return reply.code(500).send({ success: false, message: "Unable to retrieve business metrics." });
      }

      return {
        success: true,
        businesses: (businesses ?? []).map((business) => ({
          ...business,
          branch_count: (branches.data ?? []).filter((row) => row.business_id === business.id).length,
          member_count: (memberships.data ?? []).filter((row) => row.business_id === business.id && row.status === "active").length,
          order_count: (orders.data ?? []).filter((row) => row.business_id === business.id).length,
        })),
      };
    },
  );
}
