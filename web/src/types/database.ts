export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      articles: {
        Row: {
          author: string | null;
          canonical_url: string;
          content_hash: string | null;
          created_at: string;
          embedding: string | null;
          embedding_model: string | null;
          excerpt: string | null;
          extracted_text: string | null;
          fetched_at: string;
          id: string;
          image_url: string | null;
          language: string | null;
          metadata: NonNullable<Json>;
          published_at: string | null;
          source_id: string;
          status: string;
          title: string;
          updated_at: string;
          url: string;
        };
        ComputedFields: never;
        Insert: {
          author?: string | null;
          canonical_url: string;
          content_hash?: string | null;
          created_at?: string;
          embedding?: string | null;
          embedding_model?: string | null;
          excerpt?: string | null;
          extracted_text?: string | null;
          fetched_at?: string;
          id?: string;
          image_url?: string | null;
          language?: string | null;
          metadata?: NonNullable<Json>;
          published_at?: string | null;
          source_id: string;
          status?: string;
          title: string;
          updated_at?: string;
          url: string;
        };
        Update: {
          author?: string | null;
          canonical_url?: string;
          content_hash?: string | null;
          created_at?: string;
          embedding?: string | null;
          embedding_model?: string | null;
          excerpt?: string | null;
          extracted_text?: string | null;
          fetched_at?: string;
          id?: string;
          image_url?: string | null;
          language?: string | null;
          metadata?: NonNullable<Json>;
          published_at?: string | null;
          source_id?: string;
          status?: string;
          title?: string;
          updated_at?: string;
          url?: string;
        };
        Relationships: [
          {
            foreignKeyName: "articles_source_id_fkey";
            columns: ["source_id"];
            isOneToOne: false;
            referencedRelation: "sources";
            referencedColumns: ["id"];
          },
        ];
      };
      bookmarks: {
        Row: {
          created_at: string;
          post_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          post_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          post_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bookmarks_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "post_cards";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookmarks_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "posts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookmarks_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      categories: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          name: string;
          slug: string;
          sort_order: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          name: string;
          slug: string;
          sort_order?: number;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          name?: string;
          slug?: string;
          sort_order?: number;
        };
        Relationships: [];
      };
      cluster_articles: {
        Row: {
          added_at: string;
          article_id: string;
          cluster_id: string;
          is_primary: boolean;
          similarity: number | null;
        };
        ComputedFields: never;
        Insert: {
          added_at?: string;
          article_id: string;
          cluster_id: string;
          is_primary?: boolean;
          similarity?: number | null;
        };
        Update: {
          added_at?: string;
          article_id?: string;
          cluster_id?: string;
          is_primary?: boolean;
          similarity?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "cluster_articles_article_id_fkey";
            columns: ["article_id"];
            isOneToOne: true;
            referencedRelation: "articles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cluster_articles_cluster_id_fkey";
            columns: ["cluster_id"];
            isOneToOne: false;
            referencedRelation: "story_clusters";
            referencedColumns: ["id"];
          },
        ];
      };
      editorial_drafts: {
        Row: {
          cluster_id: string;
          created_at: string;
          expanded_summary: string | null;
          generated_at: string;
          generation_error: string | null;
          generation_status: string;
          headline: string | null;
          id: string;
          importance_score: number | null;
          input_article_ids: string[];
          model_name: string;
          prompt_version: string;
          raw_output: Json | null;
          reviewed_at: string | null;
          reviewer_id: string | null;
          reviewer_notes: string | null;
          reviewer_status: string;
          sources: NonNullable<Json>;
          suggested_categories: string[];
          suggested_tags: string[];
          summary: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          cluster_id: string;
          created_at?: string;
          expanded_summary?: string | null;
          generated_at?: string;
          generation_error?: string | null;
          generation_status: string;
          headline?: string | null;
          id?: string;
          importance_score?: number | null;
          input_article_ids?: string[];
          model_name: string;
          prompt_version: string;
          raw_output?: Json | null;
          reviewed_at?: string | null;
          reviewer_id?: string | null;
          reviewer_notes?: string | null;
          reviewer_status?: string;
          sources?: NonNullable<Json>;
          suggested_categories?: string[];
          suggested_tags?: string[];
          summary?: string | null;
          updated_at?: string;
        };
        Update: {
          cluster_id?: string;
          created_at?: string;
          expanded_summary?: string | null;
          generated_at?: string;
          generation_error?: string | null;
          generation_status?: string;
          headline?: string | null;
          id?: string;
          importance_score?: number | null;
          input_article_ids?: string[];
          model_name?: string;
          prompt_version?: string;
          raw_output?: Json | null;
          reviewed_at?: string | null;
          reviewer_id?: string | null;
          reviewer_notes?: string | null;
          reviewer_status?: string;
          sources?: NonNullable<Json>;
          suggested_categories?: string[];
          suggested_tags?: string[];
          summary?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "editorial_drafts_cluster_id_fkey";
            columns: ["cluster_id"];
            isOneToOne: false;
            referencedRelation: "story_clusters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "editorial_drafts_reviewer_id_fkey";
            columns: ["reviewer_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      pipeline_jobs: {
        Row: {
          completed_at: string | null;
          created_at: string;
          error_message: string | null;
          id: string;
          job_type: string;
          metadata: NonNullable<Json>;
          started_at: string | null;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string | null;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          job_type: string;
          metadata?: NonNullable<Json>;
          started_at?: string | null;
          status?: string;
        };
        Update: {
          completed_at?: string | null;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          job_type?: string;
          metadata?: NonNullable<Json>;
          started_at?: string | null;
          status?: string;
        };
        Relationships: [];
      };
      post_categories: {
        Row: {
          category_id: string;
          is_primary: boolean;
          post_id: string;
        };
        ComputedFields: never;
        Insert: {
          category_id: string;
          is_primary?: boolean;
          post_id: string;
        };
        Update: {
          category_id?: string;
          is_primary?: boolean;
          post_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "post_categories_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "post_categories_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "post_cards";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "post_categories_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "posts";
            referencedColumns: ["id"];
          },
        ];
      };
      post_sources: {
        Row: {
          article_id: string | null;
          id: string;
          position: number;
          post_id: string;
          published_at: string | null;
          source_name: string;
          title: string | null;
          url: string;
        };
        ComputedFields: never;
        Insert: {
          article_id?: string | null;
          id?: string;
          position?: number;
          post_id: string;
          published_at?: string | null;
          source_name: string;
          title?: string | null;
          url: string;
        };
        Update: {
          article_id?: string | null;
          id?: string;
          position?: number;
          post_id?: string;
          published_at?: string | null;
          source_name?: string;
          title?: string | null;
          url?: string;
        };
        Relationships: [
          {
            foreignKeyName: "post_sources_article_id_fkey";
            columns: ["article_id"];
            isOneToOne: false;
            referencedRelation: "articles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "post_sources_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "post_cards";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "post_sources_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "posts";
            referencedColumns: ["id"];
          },
        ];
      };
      posts: {
        Row: {
          cluster_id: string | null;
          created_at: string;
          created_by: string | null;
          editorial_draft_id: string | null;
          expanded_summary: string | null;
          headline: string;
          id: string;
          image_url: string | null;
          importance_score: number;
          published_at: string;
          status: string;
          summary: string;
          tags: string[];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          cluster_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          editorial_draft_id?: string | null;
          expanded_summary?: string | null;
          headline: string;
          id?: string;
          image_url?: string | null;
          importance_score?: number;
          published_at?: string;
          status?: string;
          summary: string;
          tags?: string[];
          updated_at?: string;
        };
        Update: {
          cluster_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          editorial_draft_id?: string | null;
          expanded_summary?: string | null;
          headline?: string;
          id?: string;
          image_url?: string | null;
          importance_score?: number;
          published_at?: string;
          status?: string;
          summary?: string;
          tags?: string[];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "posts_cluster_id_fkey";
            columns: ["cluster_id"];
            isOneToOne: false;
            referencedRelation: "story_clusters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "posts_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "posts_editorial_draft_id_fkey";
            columns: ["editorial_draft_id"];
            isOneToOne: true;
            referencedRelation: "editorial_drafts";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          created_at: string;
          display_name: string | null;
          id: string;
          onboarding_completed_at: string | null;
          role: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          display_name?: string | null;
          id: string;
          onboarding_completed_at?: string | null;
          role?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          display_name?: string | null;
          id?: string;
          onboarding_completed_at?: string | null;
          role?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      sources: {
        Row: {
          config: NonNullable<Json>;
          consecutive_failures: number;
          created_at: string;
          etag: string | null;
          feed_url: string | null;
          homepage_url: string | null;
          id: string;
          is_active: boolean;
          last_error: string | null;
          last_error_at: string | null;
          last_fetched_at: string | null;
          last_modified: string | null;
          name: string;
          slug: string;
          source_type: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          config?: NonNullable<Json>;
          consecutive_failures?: number;
          created_at?: string;
          etag?: string | null;
          feed_url?: string | null;
          homepage_url?: string | null;
          id?: string;
          is_active?: boolean;
          last_error?: string | null;
          last_error_at?: string | null;
          last_fetched_at?: string | null;
          last_modified?: string | null;
          name: string;
          slug: string;
          source_type: string;
          updated_at?: string;
        };
        Update: {
          config?: NonNullable<Json>;
          consecutive_failures?: number;
          created_at?: string;
          etag?: string | null;
          feed_url?: string | null;
          homepage_url?: string | null;
          id?: string;
          is_active?: boolean;
          last_error?: string | null;
          last_error_at?: string | null;
          last_fetched_at?: string | null;
          last_modified?: string | null;
          name?: string;
          slug?: string;
          source_type?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      story_clusters: {
        Row: {
          centroid: string | null;
          created_at: string;
          first_seen_at: string;
          has_new_sources: boolean;
          id: string;
          importance_score: number | null;
          last_article_at: string | null;
          status: string;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          centroid?: string | null;
          created_at?: string;
          first_seen_at?: string;
          has_new_sources?: boolean;
          id?: string;
          importance_score?: number | null;
          last_article_at?: string | null;
          status?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          centroid?: string | null;
          created_at?: string;
          first_seen_at?: string;
          has_new_sources?: boolean;
          id?: string;
          importance_score?: number | null;
          last_article_at?: string | null;
          status?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      user_interactions: {
        Row: {
          created_at: string;
          id: string;
          interaction_type: string;
          metadata: NonNullable<Json>;
          post_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          interaction_type: string;
          metadata?: NonNullable<Json>;
          post_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          interaction_type?: string;
          metadata?: NonNullable<Json>;
          post_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_interactions_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "post_cards";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "user_interactions_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "posts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "user_interactions_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      user_interests: {
        Row: {
          category_id: string;
          created_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          category_id: string;
          created_at?: string;
          user_id: string;
        };
        Update: {
          category_id?: string;
          created_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_interests_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "user_interests_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      cluster_possible_duplicates: {
        Row: {
          cluster_id: string | null;
          related_cluster_id: string | null;
          similarity: number | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
      post_cards: {
        Row: {
          categories: NonNullable<Json>;
          category_slugs: string[];
          expanded_summary: string | null;
          headline: string;
          id: string;
          image_url: string | null;
          importance_score: number;
          primary_category: Json | null;
          published_at: string;
          sources: NonNullable<Json>;
          status: string;
          summary: string;
          tags: string[];
        };
        ComputedFields: never;
        Insert: {
          categories?: never;
          category_slugs?: never;
          expanded_summary?: string | null;
          headline?: string | null;
          id?: string | null;
          image_url?: string | null;
          importance_score?: number | null;
          primary_category?: never;
          published_at?: string | null;
          sources?: never;
          status?: string | null;
          summary?: string | null;
          tags?: string[] | null;
        };
        Update: {
          categories?: never;
          category_slugs?: never;
          expanded_summary?: string | null;
          headline?: string | null;
          id?: string | null;
          image_url?: string | null;
          importance_score?: number | null;
          primary_category?: never;
          published_at?: string | null;
          sources?: never;
          status?: string | null;
          summary?: string | null;
          tags?: string[] | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      admin_create_post: {
        Args: {
          p_category_slugs: string[];
          p_expanded_summary?: string;
          p_headline: string;
          p_image_url?: string;
          p_importance_score?: number;
          p_sources: Json;
          p_summary: string;
          p_tags?: string[];
        };
        Returns: string;
      };
      admin_update_post: {
        Args: {
          p_category_slugs: string[];
          p_expanded_summary?: string;
          p_headline: string;
          p_image_url?: string;
          p_importance_score?: number;
          p_post_id: string;
          p_summary: string;
          p_tags?: string[];
        };
        Returns: undefined;
      };
      approve_draft: {
        Args: {
          p_category_slugs?: string[];
          p_draft_id: string;
          p_expanded_summary?: string;
          p_headline?: string;
          p_image_url?: string;
          p_importance_score?: number;
          p_reviewer_notes?: string;
          p_summary?: string;
          p_tags?: string[];
        };
        Returns: string;
      };
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean };
      reject_draft: {
        Args: { p_draft_id: string; p_reviewer_notes?: string };
        Returns: undefined;
      };
      set_my_interests: {
        Args: { p_category_ids: string[] };
        Returns: undefined;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
