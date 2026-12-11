-- Ensure each business has only one main branch.
CREATE UNIQUE INDEX IF NOT EXISTS branches_one_main_per_business
ON public.branches (business_id)
WHERE is_main = true;
