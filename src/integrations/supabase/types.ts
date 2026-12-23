export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.2"
  }
  public: {
    Tables: {
      activity_logs: {
        Row: {
          activity: string
          created_at: string
          id: string
          metadata: NonNullable<Json>
          organization_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          activity: string
          created_at?: string
          id?: string
          metadata?: NonNullable<Json>
          organization_id?: string | null
          user_id: string
        }
        Update: {
          activity?: string
          created_at?: string
          id?: string
          metadata?: NonNullable<Json>
          organization_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_user_id: string | null
          correlation_id: string
          created_at: string
          entity_id: string | null
          entity_type: string
          id: string
          metadata: NonNullable<Json>
          organization_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_user_id?: string | null
          correlation_id?: string
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: string
          metadata?: NonNullable<Json>
          organization_id?: string | null
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          correlation_id?: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
          metadata?: NonNullable<Json>
          organization_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      branches: {
        Row: {
          address: string | null
          archived_at: string | null
          code: string
          created_at: string
          created_by: string | null
          email: string | null
          id: string
          manager_membership_id: string | null
          name: string
          organization_id: string
          phone: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          archived_at?: string | null
          code: string
          created_at?: string
          created_by?: string | null
          email?: string | null
          id?: string
          manager_membership_id?: string | null
          name: string
          organization_id: string
          phone?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          archived_at?: string | null
          code?: string
          created_at?: string
          created_by?: string | null
          email?: string | null
          id?: string
          manager_membership_id?: string | null
          name?: string
          organization_id?: string
          phone?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "branches_manager_fk"
            columns: ["organization_id", "manager_membership_id"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "branches_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      departments: {
        Row: {
          branch_id: string | null
          code: string
          created_at: string
          created_by: string | null
          id: string
          name: string
          organization_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          branch_id?: string | null
          code: string
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          organization_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          branch_id?: string | null
          code?: string
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          organization_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "departments_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "departments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      devices: {
        Row: {
          app_version: string | null
          created_at: string
          device_name: string | null
          id: string
          last_seen_at: string
          platform: string
          push_token: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          app_version?: string | null
          created_at?: string
          device_name?: string | null
          id?: string
          last_seen_at?: string
          platform: string
          push_token?: string | null
          user_id: string
        }
        Update: {
          app_version?: string | null
          created_at?: string
          device_name?: string | null
          id?: string
          last_seen_at?: string
          platform?: string
          push_token?: string | null
          user_id?: string
        }
        Relationships: []
      }
      identifier_schemes: {
        Row: {
          academic_year: string | null
          allow_manual: boolean
          created_at: string
          created_by: string | null
          entity_type: string
          id: string
          include_branch_code: boolean
          include_department_code: boolean
          include_year: boolean
          is_active: boolean
          name: string
          organization_id: string
          prefix: string
          reset_policy: string
          separator: string
          sequence_length: number
          start_number: number
          suffix: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academic_year?: string | null
          allow_manual?: boolean
          created_at?: string
          created_by?: string | null
          entity_type?: string
          id?: string
          include_branch_code?: boolean
          include_department_code?: boolean
          include_year?: boolean
          is_active?: boolean
          name: string
          organization_id: string
          prefix?: string
          reset_policy?: string
          separator?: string
          sequence_length?: number
          start_number?: number
          suffix?: string
          updated_at?: string
        }
        Update: {
          academic_year?: string | null
          allow_manual?: boolean
          created_at?: string
          created_by?: string | null
          entity_type?: string
          id?: string
          include_branch_code?: boolean
          include_department_code?: boolean
          include_year?: boolean
          is_active?: boolean
          name?: string
          organization_id?: string
          prefix?: string
          reset_policy?: string
          separator?: string
          sequence_length?: number
          start_number?: number
          suffix?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "identifier_schemes_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      identifier_sequences: {
        Row: {
          current_value: number
          id: string
          organization_id: string
          scheme_id: string
          scope_key: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          current_value: number
          id?: string
          organization_id: string
          scheme_id: string
          scope_key?: string
          updated_at?: string
        }
        Update: {
          current_value?: number
          id?: string
          organization_id?: string
          scheme_id?: string
          scope_key?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "identifier_sequences_organization_id_scheme_id_fkey"
            columns: ["organization_id", "scheme_id"]
            isOneToOne: false
            referencedRelation: "identifier_schemes"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      issued_identifiers: {
        Row: {
          branch_id: string | null
          department_id: string | null
          id: string
          identifier: string
          is_manual: boolean
          issued_at: string
          issued_by: string | null
          organization_id: string
          person_id: string | null
          scheme_id: string
          sequence_value: number | null
        }
        ComputedFields: never
        Insert: {
          branch_id?: string | null
          department_id?: string | null
          id?: string
          identifier: string
          is_manual?: boolean
          issued_at?: string
          issued_by?: string | null
          organization_id: string
          person_id?: string | null
          scheme_id: string
          sequence_value?: number | null
        }
        Update: {
          branch_id?: string | null
          department_id?: string | null
          id?: string
          identifier?: string
          is_manual?: boolean
          issued_at?: string
          issued_by?: string | null
          organization_id?: string
          person_id?: string | null
          scheme_id?: string
          sequence_value?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "issued_identifiers_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "issued_identifiers_organization_id_department_id_fkey"
            columns: ["organization_id", "department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "issued_identifiers_organization_id_person_id_fkey"
            columns: ["organization_id", "person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "issued_identifiers_organization_id_scheme_id_fkey"
            columns: ["organization_id", "scheme_id"]
            isOneToOne: false
            referencedRelation: "identifier_schemes"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      organization_features: {
        Row: {
          enabled: boolean
          feature_key: string
          organization_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          feature_key: string
          organization_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          enabled?: boolean
          feature_key?: string
          organization_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "organization_features_feature_key_fkey"
            columns: ["feature_key"]
            isOneToOne: false
            referencedRelation: "platform_features"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "organization_features_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_memberships: {
        Row: {
          activated_at: string | null
          created_at: string
          id: string
          invite_email: string
          invited_at: string
          invited_by: string | null
          organization_id: string
          person_id: string
          status: string
          suspended_at: string | null
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          created_at?: string
          id?: string
          invite_email: string
          invited_at?: string
          invited_by?: string | null
          organization_id: string
          person_id: string
          status?: string
          suspended_at?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          activated_at?: string | null
          created_at?: string
          id?: string
          invite_email?: string
          invited_at?: string
          invited_by?: string | null
          organization_id?: string
          person_id?: string
          status?: string
          suspended_at?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "organization_memberships_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "organization_memberships_organization_id_person_id_fkey"
            columns: ["organization_id", "person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "organization_memberships_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_settings: {
        Row: {
          branding: NonNullable<Json>
          date_format: string
          number_format: string
          organization_id: string
          updated_at: string
          week_start: number
        }
        ComputedFields: never
        Insert: {
          branding?: NonNullable<Json>
          date_format?: string
          number_format?: string
          organization_id: string
          updated_at?: string
          week_start?: number
        }
        Update: {
          branding?: NonNullable<Json>
          date_format?: string
          number_format?: string
          organization_id?: string
          updated_at?: string
          week_start?: number
        }
        Relationships: [
          {
            foreignKeyName: "organization_settings_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: true
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          address: string | null
          archived_at: string | null
          contact_email: string | null
          contact_phone: string | null
          country_code: string
          created_at: string
          created_by: string | null
          currency_code: string
          id: string
          locale: string
          logo_path: string | null
          name: string
          name_en: string | null
          slug: string
          status: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          archived_at?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          country_code?: string
          created_at?: string
          created_by?: string | null
          currency_code?: string
          id?: string
          locale?: string
          logo_path?: string | null
          name: string
          name_en?: string | null
          slug: string
          status?: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          archived_at?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          country_code?: string
          created_at?: string
          created_by?: string | null
          currency_code?: string
          id?: string
          locale?: string
          logo_path?: string | null
          name?: string
          name_en?: string | null
          slug?: string
          status?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      permissions: {
        Row: {
          key: string
          module: string
          name_ar: string
          name_en: string
          scope: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          key: string
          module: string
          name_ar: string
          name_en: string
          scope: string
          sort_order?: number
        }
        Update: {
          key?: string
          module?: string
          name_ar?: string
          name_en?: string
          scope?: string
          sort_order?: number
        }
        Relationships: []
      }
      persons: {
        Row: {
          created_at: string
          created_by: string | null
          date_of_birth: string | null
          email: string | null
          full_name: string
          full_name_en: string | null
          gender: string | null
          id: string
          national_id: string | null
          organization_id: string
          phone: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          date_of_birth?: string | null
          email?: string | null
          full_name: string
          full_name_en?: string | null
          gender?: string | null
          id?: string
          national_id?: string | null
          organization_id: string
          phone?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          date_of_birth?: string | null
          email?: string | null
          full_name?: string
          full_name_en?: string | null
          gender?: string | null
          id?: string
          national_id?: string | null
          organization_id?: string
          phone?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "persons_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_features: {
        Row: {
          is_available: boolean
          is_core: boolean
          key: string
          name_ar: string
          name_en: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          is_available?: boolean
          is_core?: boolean
          key: string
          name_ar: string
          name_en: string
          sort_order?: number
        }
        Update: {
          is_available?: boolean
          is_core?: boolean
          key?: string
          name_ar?: string
          name_en?: string
          sort_order?: number
        }
        Relationships: []
      }
      platform_settings: {
        Row: {
          bootstrap_admin_email: string | null
          default_language: string
          default_timezone: string
          id: boolean
          logo_path: string | null
          platform_name_ar: string
          platform_name_en: string
          registration_defaults: NonNullable<Json>
          setup_completed_at: string | null
          supported_countries: NonNullable<Json>
          supported_currencies: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bootstrap_admin_email?: string | null
          default_language?: string
          default_timezone?: string
          id?: boolean
          logo_path?: string | null
          platform_name_ar?: string
          platform_name_en?: string
          registration_defaults?: NonNullable<Json>
          setup_completed_at?: string | null
          supported_countries?: NonNullable<Json>
          supported_currencies?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          bootstrap_admin_email?: string | null
          default_language?: string
          default_timezone?: string
          id?: boolean
          logo_path?: string | null
          platform_name_ar?: string
          platform_name_en?: string
          registration_defaults?: NonNullable<Json>
          setup_completed_at?: string | null
          supported_countries?: NonNullable<Json>
          supported_currencies?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: []
      }
      positions: {
        Row: {
          created_at: string
          department_id: string | null
          id: string
          organization_id: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          department_id?: string | null
          id?: string
          organization_id: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          department_id?: string | null
          id?: string
          organization_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "positions_organization_id_department_id_fkey"
            columns: ["organization_id", "department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "positions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      registration_codes: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          expires_at: string
          id: string
          organization_id: string
          person_id: string | null
          purpose: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          code?: string
          created_at?: string
          created_by?: string | null
          expires_at: string
          id?: string
          organization_id: string
          person_id?: string | null
          purpose?: string
          used_at?: string | null
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          expires_at?: string
          id?: string
          organization_id?: string
          person_id?: string | null
          purpose?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "registration_codes_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "registration_codes_organization_id_person_id_fkey"
            columns: ["organization_id", "person_id"]
            isOneToOne: false
            referencedRelation: "persons"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          created_at: string
          granted_by: string | null
          organization_id: string | null
          permission_key: string
          role_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          granted_by?: string | null
          organization_id?: string | null
          permission_key: string
          role_id: string
        }
        Update: {
          created_at?: string
          granted_by?: string | null
          organization_id?: string | null
          permission_key?: string
          role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "role_permissions_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "role_permissions_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      roles: {
        Row: {
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          is_system: boolean
          key: string
          name_ar: string
          name_en: string
          organization_id: string | null
          scope: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_system?: boolean
          key: string
          name_ar: string
          name_en: string
          organization_id?: string | null
          scope: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          is_system?: boolean
          key?: string
          name_ar?: string
          name_en?: string
          organization_id?: string | null
          scope?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "roles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_invoices: {
        Row: {
          amount: number
          created_at: string
          currency_code: string
          due_date: string | null
          id: string
          organization_id: string
          period_end: string
          period_start: string
          status: string
          subscription_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          currency_code: string
          due_date?: string | null
          id?: string
          organization_id: string
          period_end: string
          period_start: string
          status?: string
          subscription_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          currency_code?: string
          due_date?: string | null
          id?: string
          organization_id?: string
          period_end?: string
          period_start?: string
          status?: string
          subscription_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_invoices_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_invoices_organization_id_subscription_id_fkey"
            columns: ["organization_id", "subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      subscription_plans: {
        Row: {
          billing_interval: string
          code: string
          created_at: string
          currency_code: string
          features: NonNullable<Json>
          id: string
          is_active: boolean
          max_branches: number | null
          max_students: number | null
          max_users: number | null
          name_ar: string
          name_en: string
          price: number
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          billing_interval?: string
          code: string
          created_at?: string
          currency_code?: string
          features?: NonNullable<Json>
          id?: string
          is_active?: boolean
          max_branches?: number | null
          max_students?: number | null
          max_users?: number | null
          name_ar: string
          name_en: string
          price?: number
          sort_order?: number
          updated_at?: string
        }
        Update: {
          billing_interval?: string
          code?: string
          created_at?: string
          currency_code?: string
          features?: NonNullable<Json>
          id?: string
          is_active?: boolean
          max_branches?: number | null
          max_students?: number | null
          max_users?: number | null
          name_ar?: string
          name_en?: string
          price?: number
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          max_branches_override: number | null
          max_users_override: number | null
          notes: string | null
          organization_id: string
          period_end: string
          period_start: string
          plan_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          max_branches_override?: number | null
          max_users_override?: number | null
          notes?: string | null
          organization_id: string
          period_end: string
          period_start?: string
          plan_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          max_branches_override?: number | null
          max_users_override?: number | null
          notes?: string | null
          organization_id?: string
          period_end?: string
          period_start?: string
          plan_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      support_access_grants: {
        Row: {
          created_at: string
          expires_at: string
          granted_by: string
          grantee_user_id: string
          id: string
          organization_id: string
          reason: string
          revoked_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          granted_by: string
          grantee_user_id: string
          id?: string
          organization_id: string
          reason: string
          revoked_at?: string | null
        }
        Update: {
          created_at?: string
          expires_at?: string
          granted_by?: string
          grantee_user_id?: string
          id?: string
          organization_id?: string
          reason?: string
          revoked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "support_access_grants_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      usage_metrics: {
        Row: {
          id: string
          measured_on: string
          metric: string
          organization_id: string
          value: number
        }
        ComputedFields: never
        Insert: {
          id?: string
          measured_on?: string
          metric: string
          organization_id: string
          value?: number
        }
        Update: {
          id?: string
          measured_on?: string
          metric?: string
          organization_id?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "usage_metrics_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      user_accounts: {
        Row: {
          avatar_url: string | null
          created_at: string
          display_name: string | null
          email: string | null
          id: string
          last_seen_at: string | null
          preferred_locale: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          email?: string | null
          id: string
          last_seen_at?: string | null
          preferred_locale?: string
          status?: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          email?: string | null
          id?: string
          last_seen_at?: string | null
          preferred_locale?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      user_branch_access: {
        Row: {
          branch_id: string
          created_at: string
          granted_by: string | null
          membership_id: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          created_at?: string
          granted_by?: string | null
          membership_id: string
          organization_id: string
        }
        Update: {
          branch_id?: string
          created_at?: string
          granted_by?: string | null
          membership_id?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_branch_access_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "user_branch_access_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_branch_access_organization_id_membership_id_fkey"
            columns: ["organization_id", "membership_id"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      user_department_access: {
        Row: {
          created_at: string
          department_id: string
          granted_by: string | null
          membership_id: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          department_id: string
          granted_by?: string | null
          membership_id: string
          organization_id: string
        }
        Update: {
          created_at?: string
          department_id?: string
          granted_by?: string | null
          membership_id?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_department_access_organization_id_department_id_fkey"
            columns: ["organization_id", "department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "user_department_access_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_department_access_organization_id_membership_id_fkey"
            columns: ["organization_id", "membership_id"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      user_permission_overrides: {
        Row: {
          branch_id: string | null
          created_at: string
          created_by: string | null
          effect: string
          expires_at: string | null
          id: string
          membership_id: string
          organization_id: string
          permission_key: string
          reason: string | null
        }
        ComputedFields: never
        Insert: {
          branch_id?: string | null
          created_at?: string
          created_by?: string | null
          effect: string
          expires_at?: string | null
          id?: string
          membership_id: string
          organization_id: string
          permission_key: string
          reason?: string | null
        }
        Update: {
          branch_id?: string | null
          created_at?: string
          created_by?: string | null
          effect?: string
          expires_at?: string | null
          id?: string
          membership_id?: string
          organization_id?: string
          permission_key?: string
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_permission_overrides_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "user_permission_overrides_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_permission_overrides_organization_id_membership_id_fkey"
            columns: ["organization_id", "membership_id"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "user_permission_overrides_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["key"]
          },
        ]
      }
      user_roles: {
        Row: {
          assigned_by: string | null
          branch_id: string | null
          created_at: string
          department_id: string | null
          id: string
          membership_id: string | null
          organization_id: string | null
          role_id: string
          scope_type: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          assigned_by?: string | null
          branch_id?: string | null
          created_at?: string
          department_id?: string | null
          id?: string
          membership_id?: string | null
          organization_id?: string | null
          role_id: string
          scope_type: string
          user_id?: string | null
        }
        Update: {
          assigned_by?: string | null
          branch_id?: string | null
          created_at?: string
          department_id?: string | null
          id?: string
          membership_id?: string | null
          organization_id?: string | null
          role_id?: string
          scope_type?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "user_roles_organization_id_department_id_fkey"
            columns: ["organization_id", "department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "user_roles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_roles_organization_id_membership_id_fkey"
            columns: ["organization_id", "membership_id"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "user_roles_organization_id_role_id_fkey"
            columns: ["organization_id", "role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "user_roles_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_invitations: { Args: Record<PropertyKey, never>; Returns: number }
      assign_manual_identifier: {
        Args: {
          _branch?: string
          _identifier: string
          _person?: string
          _scheme: string
        }
        Returns: string
      }
      can_see_branch: {
        Args: { _branch: string; _org: string }
        Returns: boolean
      }
      claim_platform_admin: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      create_organization: {
        Args: {
          _country: string
          _currency: string
          _locale: string
          _name: string
          _name_en: string
          _owner_email: string
          _owner_name: string
          _period_months?: number
          _plan_id: string
          _slug: string
          _timezone: string
        }
        Returns: string
      }
      current_membership: { Args: { _org: string }; Returns: string }
      generate_identifier: {
        Args: {
          _branch?: string
          _department?: string
          _person?: string
          _scheme: string
        }
        Returns: string
      }
      has_permission: {
        Args: { _branch?: string; _org: string; _perm: string }
        Returns: boolean
      }
      has_permission_any: {
        Args: { _org: string; _perm: string }
        Returns: boolean
      }
      has_platform_permission: { Args: { _perm: string }; Returns: boolean }
      has_support_access: { Args: { _org: string }; Returns: boolean }
      invite_member: {
        Args: {
          _branch_id?: string
          _email: string
          _full_name: string
          _org: string
          _role_id: string
          _scope_type?: string
        }
        Returns: string
      }
      my_context: { Args: Record<PropertyKey, never>; Returns: Json }
      my_org_ids: { Args: Record<PropertyKey, never>; Returns: string[] }
      my_permissions: {
        Args: { _org: string }
        Returns: {
          branch_ids: string[]
          org_wide: boolean
          permission_key: string
        }[]
      }
      platform_assign_subscription: {
        Args: {
          _max_branches?: number
          _max_users?: number
          _org: string
          _period_end: string
          _plan_id: string
          _status: string
        }
        Returns: string
      }
      platform_dashboard_stats: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      platform_needs_setup: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      platform_organization_summary: { Args: { _org: string }; Returns: Json }
      platform_set_organization_status: {
        Args: { _org: string; _status: string }
        Returns: undefined
      }
      role_is_editable: { Args: { _role: string }; Returns: boolean }
      role_within_authority: {
        Args: { _branch?: string; _org: string; _role: string }
        Returns: boolean
      }
      set_membership_status: {
        Args: { _membership: string; _status: string }
        Returns: undefined
      }
      try_uuid: { Args: { _v: string }; Returns: string }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
