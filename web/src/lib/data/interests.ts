import "server-only";

import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

export const getCategories = cache(async () => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("categories")
    .select("id, slug, name, description")
    .order("sort_order");
  if (error) throw new Error(`Could not load categories: ${error.message}`);
  return data;
});

/** Category ids the user follows. RLS limits this to the signed-in user's rows. */
export const getMyInterestIds = cache(async () => {
  const supabase = await createClient();
  const { data, error } = await supabase.from("user_interests").select("category_id");
  if (error) throw new Error(`Could not load interests: ${error.message}`);
  return data.map((r) => r.category_id);
});
