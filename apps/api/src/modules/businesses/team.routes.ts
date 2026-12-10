import type { FastifyInstance } from "fastify";
import { z } from "zod";

const businessParams = z.object({ businessId: z.string().uuid() });
const memberParams = z.object({
  businessId: z.string().uuid(),
  memberId: z.string().uuid(),
});
const accessSchema = z.object({
  role: z.enum(["admin", "manager", "staff"]),
  branch_ids: z.array(z.string().uuid()).max(100),
});
const statusSchema = z.object({
  status: z.enum(["active", "suspended"]),
});

export async function teamRoutes(app: FastifyInstance) {
  app.get(
    "/api/v1/businesses/:businessId/team-members",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = businessParams.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ success: false, message: "Invalid business ID." });
      }
      if (!request.supabase || !request.user) {
        return reply.code(401).send({ success: false, message: "Authentication required." });
      }

      const { data, error } = await request.supabase.rpc("get_business_team_members", {
        p_business_id: params.data.businessId,
      });
      if (error) {
        request.log.error(error);
        const status = error.code === "42501" ? 403 : 500;
        return reply.code(status).send({
          success: false,
          message: error.message || "Unable to retrieve team members.",
        });
      }

      return { success: true, members: data ?? [] };
    },
  );

  app.patch(
    "/api/v1/businesses/:businessId/team-members/:memberId/access",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = memberParams.safeParse(request.params);
      const body = accessSchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ success: false, message: "Invalid team access details." });
      }
      if (!request.supabase || !request.user) {
        return reply.code(401).send({ success: false, message: "Authentication required." });
      }

      const { error } = await request.supabase.rpc("update_business_member_access", {
        p_business_id: params.data.businessId,
        p_member_id: params.data.memberId,
        p_role: body.data.role,
        p_branch_ids: body.data.branch_ids,
      });
      if (error) {
        request.log.error(error);
        const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 400;
        return reply.code(status).send({
          success: false,
          message: error.message || "Unable to update team access.",
        });
      }

      return { success: true, message: "Team member access updated." };
    },
  );

  app.patch(
    "/api/v1/businesses/:businessId/team-members/:memberId/status",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = memberParams.safeParse(request.params);
      const body = statusSchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ success: false, message: "Invalid membership status details." });
      }
      if (!request.supabase || !request.user) {
        return reply.code(401).send({ success: false, message: "Authentication required." });
      }

      const { error } = await request.supabase.rpc("set_business_member_status", {
        p_business_id: params.data.businessId,
        p_member_id: params.data.memberId,
        p_status: body.data.status,
      });
      if (error) {
        request.log.error(error);
        const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 400;
        return reply.code(status).send({
          success: false,
          message: error.message || "Unable to update membership status.",
        });
      }

      return { success: true, message: "Membership status updated." };
    },
  );
}
