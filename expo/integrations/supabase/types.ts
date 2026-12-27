// Database types for this tree's canonical DDL: 24 migrations through
// 20261226180000_pentest4_sql_corrective (supabase/migrations/20261223*..
// 20261226*), including the durable-authority helper functions added
// by 170000 (has_permission_durable,
// has_permission_in_department_durable, permission_authority_expires_at,
// role_within_durable_authority), hand-pinned to those migrations'
// signatures. Honest live state: the live project has 23 migrations
// applied (through 20261225170000); 20261226180000 is NOT applied live
// yet, so these types describe the canonical chain, not the live
// schema. Regenerate from a local Postgres applying the same chain
// (supabase gen types --db-url <local> --schema public) once the
// schema is frozen, and keep expo/integrations/supabase/types.ts an
// identical copy.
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
      academic_terms: {
        Row: {
          academic_year_id: string
          code: string
          created_at: string
          created_by: string | null
          ends_on: string
          id: string
          name: string
          organization_id: string
          sort_order: number
          starts_on: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academic_year_id: string
          code: string
          created_at?: string
          created_by?: string | null
          ends_on: string
          id?: string
          name: string
          organization_id: string
          sort_order?: number
          starts_on: string
          status?: string
          updated_at?: string
        }
        Update: {
          academic_year_id?: string
          code?: string
          created_at?: string
          created_by?: string | null
          ends_on?: string
          id?: string
          name?: string
          organization_id?: string
          sort_order?: number
          starts_on?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "academic_terms_organization_id_academic_year_id_fkey"
            columns: ["organization_id", "academic_year_id"]
            isOneToOne: false
            referencedRelation: "academic_years"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      academic_years: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          ends_on: string
          id: string
          is_current: boolean
          name: string
          organization_id: string
          starts_on: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          ends_on: string
          id?: string
          is_current?: boolean
          name: string
          organization_id: string
          starts_on: string
          status?: string
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          ends_on?: string
          id?: string
          is_current?: boolean
          name?: string
          organization_id?: string
          starts_on?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "academic_years_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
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
      attendance_corrections: {
        Row: {
          corrected_by: string | null
          created_at: string
          id: string
          new_minutes_late: number | null
          new_status: string
          old_minutes_late: number | null
          old_status: string | null
          organization_id: string
          reason: string
          record_id: string
          session_id: string
          student_id: string
        }
        ComputedFields: never
        Insert: {
          corrected_by?: string | null
          created_at?: string
          id?: string
          new_minutes_late?: number | null
          new_status: string
          old_minutes_late?: number | null
          old_status?: string | null
          organization_id: string
          reason: string
          record_id: string
          session_id: string
          student_id: string
        }
        Update: {
          corrected_by?: string | null
          created_at?: string
          id?: string
          new_minutes_late?: number | null
          new_status?: string
          old_minutes_late?: number | null
          old_status?: string | null
          organization_id?: string
          reason?: string
          record_id?: string
          session_id?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_corrections_organization_id_corrected_by_fkey"
            columns: ["organization_id", "corrected_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_corrections_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_corrections_organization_id_record_id_fkey"
            columns: ["organization_id", "record_id"]
            isOneToOne: false
            referencedRelation: "attendance_records"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_corrections_organization_id_session_id_fkey"
            columns: ["organization_id", "session_id"]
            isOneToOne: false
            referencedRelation: "attendance_sessions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_corrections_organization_id_student_id_fkey"
            columns: ["organization_id", "student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      attendance_records: {
        Row: {
          created_at: string
          enrollment_id: string | null
          id: string
          marked_at: string | null
          marked_by: string | null
          minutes_late: number | null
          note: string | null
          organization_id: string
          session_id: string
          status: string | null
          student_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enrollment_id?: string | null
          id?: string
          marked_at?: string | null
          marked_by?: string | null
          minutes_late?: number | null
          note?: string | null
          organization_id: string
          session_id: string
          status?: string | null
          student_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          enrollment_id?: string | null
          id?: string
          marked_at?: string | null
          marked_by?: string | null
          minutes_late?: number | null
          note?: string | null
          organization_id?: string
          session_id?: string
          status?: string | null
          student_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_records_organization_id_enrollment_id_fkey"
            columns: ["organization_id", "enrollment_id"]
            isOneToOne: false
            referencedRelation: "enrollments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_records_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_records_organization_id_marked_by_fkey"
            columns: ["organization_id", "marked_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_records_organization_id_session_id_fkey"
            columns: ["organization_id", "session_id"]
            isOneToOne: false
            referencedRelation: "attendance_sessions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_records_organization_id_student_id_fkey"
            columns: ["organization_id", "student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      attendance_sessions: {
        Row: {
          academic_term_id: string | null
          academic_year_id: string
          approved_at: string | null
          approved_by: string | null
          branch_id: string
          class_section_id: string
          closed_at: string | null
          closed_by: string | null
          created_at: string
          id: string
          opened_by: string | null
          organization_id: string
          period_number: number | null
          reopen_reason: string | null
          reopened_at: string | null
          reopened_by: string | null
          session_date: string
          session_type: string
          status: string
          subject_id: string | null
          teacher_staff_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academic_term_id?: string | null
          academic_year_id: string
          approved_at?: string | null
          approved_by?: string | null
          branch_id: string
          class_section_id: string
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          id?: string
          opened_by?: string | null
          organization_id: string
          period_number?: number | null
          reopen_reason?: string | null
          reopened_at?: string | null
          reopened_by?: string | null
          session_date: string
          session_type?: string
          status?: string
          subject_id?: string | null
          teacher_staff_id?: string | null
          updated_at?: string
        }
        Update: {
          academic_term_id?: string | null
          academic_year_id?: string
          approved_at?: string | null
          approved_by?: string | null
          branch_id?: string
          class_section_id?: string
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          id?: string
          opened_by?: string | null
          organization_id?: string
          period_number?: number | null
          reopen_reason?: string | null
          reopened_at?: string | null
          reopened_by?: string | null
          session_date?: string
          session_type?: string
          status?: string
          subject_id?: string | null
          teacher_staff_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_sessions_organization_id_academic_term_id_fkey"
            columns: ["organization_id", "academic_term_id"]
            isOneToOne: false
            referencedRelation: "academic_terms"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_sessions_organization_id_academic_year_id_fkey"
            columns: ["organization_id", "academic_year_id"]
            isOneToOne: false
            referencedRelation: "academic_years"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_sessions_organization_id_approved_by_fkey"
            columns: ["organization_id", "approved_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_sessions_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_sessions_organization_id_class_section_id_fkey"
            columns: ["organization_id", "class_section_id"]
            isOneToOne: false
            referencedRelation: "class_sections"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_sessions_organization_id_closed_by_fkey"
            columns: ["organization_id", "closed_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_sessions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_sessions_organization_id_opened_by_fkey"
            columns: ["organization_id", "opened_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_sessions_organization_id_reopened_by_fkey"
            columns: ["organization_id", "reopened_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_sessions_organization_id_subject_id_fkey"
            columns: ["organization_id", "subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "attendance_sessions_organization_id_teacher_staff_id_fkey"
            columns: ["organization_id", "teacher_staff_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["organization_id", "id"]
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
      class_sections: {
        Row: {
          academic_year_id: string
          branch_id: string
          capacity: number
          code: string
          created_at: string
          created_by: string | null
          grade_level_id: string
          homeroom_staff_id: string | null
          id: string
          name: string
          organization_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academic_year_id: string
          branch_id: string
          capacity?: number
          code: string
          created_at?: string
          created_by?: string | null
          grade_level_id: string
          homeroom_staff_id?: string | null
          id?: string
          name: string
          organization_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          academic_year_id?: string
          branch_id?: string
          capacity?: number
          code?: string
          created_at?: string
          created_by?: string | null
          grade_level_id?: string
          homeroom_staff_id?: string | null
          id?: string
          name?: string
          organization_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "class_sections_organization_id_academic_year_id_fkey"
            columns: ["organization_id", "academic_year_id"]
            isOneToOne: false
            referencedRelation: "academic_years"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "class_sections_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "class_sections_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "class_sections_organization_id_grade_level_id_fkey"
            columns: ["organization_id", "grade_level_id"]
            isOneToOne: false
            referencedRelation: "grade_levels"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "class_sections_organization_id_homeroom_staff_id_fkey"
            columns: ["organization_id", "homeroom_staff_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["organization_id", "id"]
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
      education_stages: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          id: string
          name: string
          name_en: string | null
          organization_id: string
          sort_order: number
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          name_en?: string | null
          organization_id: string
          sort_order?: number
          status?: string
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          name_en?: string | null
          organization_id?: string
          sort_order?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "education_stages_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      enrollments: {
        Row: {
          academic_term_id: string | null
          academic_year_id: string
          applied_at: string
          branch_id: string
          class_section_id: string | null
          created_at: string
          created_by: string | null
          decided_at: string | null
          enrolled_at: string | null
          id: string
          notes: string | null
          organization_id: string
          status: string
          student_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academic_term_id?: string | null
          academic_year_id: string
          applied_at?: string
          branch_id: string
          class_section_id?: string | null
          created_at?: string
          created_by?: string | null
          decided_at?: string | null
          enrolled_at?: string | null
          id?: string
          notes?: string | null
          organization_id: string
          status?: string
          student_id: string
          updated_at?: string
        }
        Update: {
          academic_term_id?: string | null
          academic_year_id?: string
          applied_at?: string
          branch_id?: string
          class_section_id?: string | null
          created_at?: string
          created_by?: string | null
          decided_at?: string | null
          enrolled_at?: string | null
          id?: string
          notes?: string | null
          organization_id?: string
          status?: string
          student_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "enrollments_organization_id_academic_term_id_fkey"
            columns: ["organization_id", "academic_term_id"]
            isOneToOne: false
            referencedRelation: "academic_terms"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "enrollments_organization_id_academic_year_id_fkey"
            columns: ["organization_id", "academic_year_id"]
            isOneToOne: false
            referencedRelation: "academic_years"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "enrollments_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "enrollments_organization_id_class_section_id_fkey"
            columns: ["organization_id", "class_section_id"]
            isOneToOne: false
            referencedRelation: "class_sections"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "enrollments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "enrollments_organization_id_student_id_fkey"
            columns: ["organization_id", "student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      fee_items: {
        Row: {
          academic_year_id: string | null
          amount: number
          branch_id: string | null
          category: string
          code: string
          created_at: string
          created_by: string | null
          grade_level_id: string | null
          id: string
          name: string
          organization_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academic_year_id?: string | null
          amount: number
          branch_id?: string | null
          category?: string
          code: string
          created_at?: string
          created_by?: string | null
          grade_level_id?: string | null
          id?: string
          name: string
          organization_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          academic_year_id?: string | null
          amount?: number
          branch_id?: string | null
          category?: string
          code?: string
          created_at?: string
          created_by?: string | null
          grade_level_id?: string | null
          id?: string
          name?: string
          organization_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fee_items_organization_id_academic_year_id_fkey"
            columns: ["organization_id", "academic_year_id"]
            isOneToOne: false
            referencedRelation: "academic_years"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "fee_items_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "fee_items_organization_id_created_by_fkey"
            columns: ["organization_id", "created_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "fee_items_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fee_items_organization_id_grade_level_id_fkey"
            columns: ["organization_id", "grade_level_id"]
            isOneToOne: false
            referencedRelation: "grade_levels"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      finance_corrections: {
        Row: {
          action: string
          actor_id: string | null
          amount: number
          branch_id: string
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          organization_id: string
          reason: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          amount: number
          branch_id: string
          created_at?: string
          entity_id: string
          entity_type: string
          id?: string
          organization_id: string
          reason: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          amount?: number
          branch_id?: string
          created_at?: string
          entity_id?: string
          entity_type?: string
          id?: string
          organization_id?: string
          reason?: string
        }
        Relationships: [
          {
            foreignKeyName: "finance_corrections_organization_id_actor_id_fkey"
            columns: ["organization_id", "actor_id"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_corrections_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "finance_corrections_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      finance_number_sequences: {
        Row: {
          current_value: number
          organization_id: string
          prefix: string
          updated_at: string
          year: number
        }
        ComputedFields: never
        Insert: {
          current_value: number
          organization_id: string
          prefix: string
          updated_at?: string
          year: number
        }
        Update: {
          current_value?: number
          organization_id?: string
          prefix?: string
          updated_at?: string
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "finance_number_sequences_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      grade_assessments: {
        Row: {
          academic_term_id: string
          academic_year_id: string
          approved_at: string | null
          approved_by: string | null
          archive_reason: string | null
          archived_at: string | null
          archived_by: string | null
          assessment_date: string
          branch_id: string
          class_section_id: string
          closed_at: string | null
          closed_by: string | null
          created_at: string
          created_by: string | null
          id: string
          kind: string
          max_score: number
          organization_id: string
          published_at: string | null
          published_by: string | null
          reopen_reason: string | null
          reopened_at: string | null
          reopened_by: string | null
          status: string
          subject_id: string
          teacher_staff_id: string | null
          title: string
          updated_at: string
          weight: number
        }
        ComputedFields: never
        Insert: {
          academic_term_id: string
          academic_year_id: string
          approved_at?: string | null
          approved_by?: string | null
          archive_reason?: string | null
          archived_at?: string | null
          archived_by?: string | null
          assessment_date?: string
          branch_id: string
          class_section_id: string
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          max_score: number
          organization_id: string
          published_at?: string | null
          published_by?: string | null
          reopen_reason?: string | null
          reopened_at?: string | null
          reopened_by?: string | null
          status?: string
          subject_id: string
          teacher_staff_id?: string | null
          title: string
          updated_at?: string
          weight?: number
        }
        Update: {
          academic_term_id?: string
          academic_year_id?: string
          approved_at?: string | null
          approved_by?: string | null
          archive_reason?: string | null
          archived_at?: string | null
          archived_by?: string | null
          assessment_date?: string
          branch_id?: string
          class_section_id?: string
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          max_score?: number
          organization_id?: string
          published_at?: string | null
          published_by?: string | null
          reopen_reason?: string | null
          reopened_at?: string | null
          reopened_by?: string | null
          status?: string
          subject_id?: string
          teacher_staff_id?: string | null
          title?: string
          updated_at?: string
          weight?: number
        }
        Relationships: []
      }
      grade_corrections: {
        Row: {
          assessment_id: string
          corrected_by: string | null
          created_at: string
          id: string
          new_score: number | null
          new_status: string
          old_score: number | null
          old_status: string | null
          organization_id: string
          reason: string
          score_id: string
          student_id: string
        }
        ComputedFields: never
        Insert: {
          assessment_id: string
          corrected_by?: string | null
          created_at?: string
          id?: string
          new_score?: number | null
          new_status: string
          old_score?: number | null
          old_status?: string | null
          organization_id: string
          reason: string
          score_id: string
          student_id: string
        }
        Update: {
          assessment_id?: string
          corrected_by?: string | null
          created_at?: string
          id?: string
          new_score?: number | null
          new_status?: string
          old_score?: number | null
          old_status?: string | null
          organization_id?: string
          reason?: string
          score_id?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "grade_corrections_organization_id_assessment_id_fkey"
            columns: ["organization_id", "assessment_id"]
            isOneToOne: false
            referencedRelation: "grade_assessments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "grade_corrections_organization_id_corrected_by_fkey"
            columns: ["organization_id", "corrected_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "grade_corrections_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grade_corrections_organization_id_score_id_fkey"
            columns: ["organization_id", "score_id"]
            isOneToOne: false
            referencedRelation: "grade_scores"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "grade_corrections_organization_id_student_id_fkey"
            columns: ["organization_id", "student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      grade_levels: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          id: string
          name: string
          name_en: string | null
          organization_id: string
          sort_order: number
          stage_id: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          name_en?: string | null
          organization_id: string
          sort_order?: number
          stage_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          name_en?: string | null
          organization_id?: string
          sort_order?: number
          stage_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "grade_levels_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grade_levels_organization_id_stage_id_fkey"
            columns: ["organization_id", "stage_id"]
            isOneToOne: false
            referencedRelation: "education_stages"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      grade_scores: {
        Row: {
          assessment_id: string
          created_at: string
          enrollment_id: string | null
          id: string
          marked_at: string | null
          marked_by: string | null
          note: string | null
          organization_id: string
          score: number | null
          status: string | null
          student_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assessment_id: string
          created_at?: string
          enrollment_id?: string | null
          id?: string
          marked_at?: string | null
          marked_by?: string | null
          note?: string | null
          organization_id: string
          score?: number | null
          status?: string | null
          student_id: string
          updated_at?: string
        }
        Update: {
          assessment_id?: string
          created_at?: string
          enrollment_id?: string | null
          id?: string
          marked_at?: string | null
          marked_by?: string | null
          note?: string | null
          organization_id?: string
          score?: number | null
          status?: string | null
          student_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "grade_scores_organization_id_assessment_id_fkey"
            columns: ["organization_id", "assessment_id"]
            isOneToOne: false
            referencedRelation: "grade_assessments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "grade_scores_organization_id_enrollment_id_fkey"
            columns: ["organization_id", "enrollment_id"]
            isOneToOne: false
            referencedRelation: "enrollments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "grade_scores_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grade_scores_organization_id_marked_by_fkey"
            columns: ["organization_id", "marked_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "grade_scores_organization_id_student_id_fkey"
            columns: ["organization_id", "student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      guardians: {
        Row: {
          address: string | null
          created_at: string
          created_by: string | null
          id: string
          occupation: string | null
          organization_id: string
          person_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          occupation?: string | null
          organization_id: string
          person_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          occupation?: string | null
          organization_id?: string
          person_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guardians_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guardians_organization_id_person_id_fkey"
            columns: ["organization_id", "person_id"]
            isOneToOne: true
            referencedRelation: "persons"
            referencedColumns: ["organization_id", "id"]
          },
        ]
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
      invoice_installments: {
        Row: {
          amount: number
          created_at: string
          due_date: string
          id: string
          invoice_id: string
          organization_id: string
          paid_amount: number
          seq: number
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          due_date: string
          id?: string
          invoice_id: string
          organization_id: string
          paid_amount?: number
          seq: number
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          created_at?: string
          due_date?: string
          id?: string
          invoice_id?: string
          organization_id?: string
          paid_amount?: number
          seq?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_installments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_installments_organization_id_invoice_id_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "student_invoices"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      invoice_lines: {
        Row: {
          amount: number
          created_at: string
          description: string
          fee_item_id: string | null
          id: string
          invoice_id: string
          organization_id: string
          quantity: number
          unit_amount: number
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          description: string
          fee_item_id?: string | null
          id?: string
          invoice_id: string
          organization_id: string
          quantity?: number
          unit_amount: number
        }
        Update: {
          amount?: number
          created_at?: string
          description?: string
          fee_item_id?: string | null
          id?: string
          invoice_id?: string
          organization_id?: string
          quantity?: number
          unit_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "invoice_lines_organization_id_fee_item_id_fkey"
            columns: ["organization_id", "fee_item_id"]
            isOneToOne: false
            referencedRelation: "fee_items"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "invoice_lines_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_lines_organization_id_invoice_id_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "student_invoices"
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
      notification_reads: {
        Row: {
          archived_at: string | null
          created_at: string
          membership_id: string
          notification_id: string
          organization_id: string
          read_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          membership_id: string
          notification_id: string
          organization_id: string
          read_at?: string | null
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          membership_id?: string
          notification_id?: string
          organization_id?: string
          read_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_reads_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_reads_organization_id_membership_id_fkey"
            columns: ["organization_id", "membership_id"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "notification_reads_organization_id_notification_id_fkey"
            columns: ["organization_id", "notification_id"]
            isOneToOne: false
            referencedRelation: "notifications"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      notifications: {
        Row: {
          audience: string
          body_ar: string | null
          body_en: string | null
          branch_id: string | null
          created_at: string
          created_by: string | null
          dedupe_key: string | null
          entity_id: string | null
          entity_type: string | null
          expires_at: string | null
          id: string
          kind: string
          link_path: string | null
          organization_id: string
          recipient_membership_id: string | null
          recipient_role_id: string | null
          required_permission: string | null
          severity: string
          title_ar: string
          title_en: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          audience: string
          body_ar?: string | null
          body_en?: string | null
          branch_id?: string | null
          created_at?: string
          created_by?: string | null
          dedupe_key?: string | null
          entity_id?: string | null
          entity_type?: string | null
          expires_at?: string | null
          id?: string
          kind: string
          link_path?: string | null
          organization_id: string
          recipient_membership_id?: string | null
          recipient_role_id?: string | null
          required_permission?: string | null
          severity?: string
          title_ar: string
          title_en: string
          updated_at?: string
        }
        Update: {
          audience?: string
          body_ar?: string | null
          body_en?: string | null
          branch_id?: string | null
          created_at?: string
          created_by?: string | null
          dedupe_key?: string | null
          entity_id?: string | null
          entity_type?: string | null
          expires_at?: string | null
          id?: string
          kind?: string
          link_path?: string | null
          organization_id?: string
          recipient_membership_id?: string | null
          recipient_role_id?: string | null
          required_permission?: string | null
          severity?: string
          title_ar?: string
          title_en?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_entity_type_fkey"
            columns: ["entity_type"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_required_permission_fkey"
            columns: ["required_permission"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["key"]
          },
        ]
      }
      organization_features: {
        Row: {
          disabled_by_plan: boolean
          enabled: boolean
          feature_key: string
          organization_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          disabled_by_plan?: boolean
          enabled?: boolean
          feature_key: string
          organization_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          disabled_by_plan?: boolean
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
      payment_allocations: {
        Row: {
          amount: number
          created_at: string
          id: string
          installment_id: string
          organization_id: string
          payment_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          id?: string
          installment_id: string
          organization_id: string
          payment_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          installment_id?: string
          organization_id?: string
          payment_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_allocations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_organization_id_installment_id_fkey"
            columns: ["organization_id", "installment_id"]
            isOneToOne: false
            referencedRelation: "invoice_installments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "payment_allocations_organization_id_payment_id_fkey"
            columns: ["organization_id", "payment_id"]
            isOneToOne: false
            referencedRelation: "student_payments"
            referencedColumns: ["organization_id", "id"]
          },
        ]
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
      portal_account_links: {
        Row: {
          created_at: string
          guardian_id: string | null
          id: string
          invitation_id: string | null
          link_kind: string
          linked_at: string
          organization_id: string
          status: string
          status_changed_at: string
          status_changed_by: string | null
          student_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          guardian_id?: string | null
          id?: string
          invitation_id?: string | null
          link_kind: string
          linked_at?: string
          organization_id: string
          status?: string
          status_changed_at?: string
          status_changed_by?: string | null
          student_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          guardian_id?: string | null
          id?: string
          invitation_id?: string | null
          link_kind?: string
          linked_at?: string
          organization_id?: string
          status?: string
          status_changed_at?: string
          status_changed_by?: string | null
          student_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "portal_account_links_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "portal_account_links_organization_id_guardian_id_fkey"
            columns: ["organization_id", "guardian_id"]
            isOneToOne: false
            referencedRelation: "guardians"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "portal_account_links_organization_id_invitation_id_fkey"
            columns: ["organization_id", "invitation_id"]
            isOneToOne: false
            referencedRelation: "portal_link_invitations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "portal_account_links_organization_id_status_changed_by_fkey"
            columns: ["organization_id", "status_changed_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "portal_account_links_organization_id_student_id_fkey"
            columns: ["organization_id", "student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "portal_account_links_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      portal_link_invitations: {
        Row: {
          consumed_at: string | null
          consumed_by: string | null
          created_at: string
          created_by: string | null
          expires_at: string
          guardian_id: string | null
          id: string
          link_kind: string
          organization_id: string
          revoked_at: string | null
          revoked_by: string | null
          student_id: string | null
          token_hash: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          consumed_at?: string | null
          consumed_by?: string | null
          created_at?: string
          created_by?: string | null
          expires_at: string
          guardian_id?: string | null
          id?: string
          link_kind: string
          organization_id: string
          revoked_at?: string | null
          revoked_by?: string | null
          student_id?: string | null
          token_hash: string
          updated_at?: string
        }
        Update: {
          consumed_at?: string | null
          consumed_by?: string | null
          created_at?: string
          created_by?: string | null
          expires_at?: string
          guardian_id?: string | null
          id?: string
          link_kind?: string
          organization_id?: string
          revoked_at?: string | null
          revoked_by?: string | null
          student_id?: string | null
          token_hash?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "portal_link_invitations_consumed_by_fkey"
            columns: ["consumed_by"]
            isOneToOne: false
            referencedRelation: "user_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "portal_link_invitations_organization_id_created_by_fkey"
            columns: ["organization_id", "created_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "portal_link_invitations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "portal_link_invitations_organization_id_guardian_id_fkey"
            columns: ["organization_id", "guardian_id"]
            isOneToOne: false
            referencedRelation: "guardians"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "portal_link_invitations_organization_id_revoked_by_fkey"
            columns: ["organization_id", "revoked_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "portal_link_invitations_organization_id_student_id_fkey"
            columns: ["organization_id", "student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["organization_id", "id"]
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
      staff_members: {
        Row: {
          branch_id: string | null
          created_at: string
          created_by: string | null
          department_id: string | null
          hire_date: string | null
          id: string
          organization_id: string
          person_id: string
          position_id: string | null
          qualification: string | null
          specialization: string | null
          staff_type: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          branch_id?: string | null
          created_at?: string
          created_by?: string | null
          department_id?: string | null
          hire_date?: string | null
          id?: string
          organization_id: string
          person_id: string
          position_id?: string | null
          qualification?: string | null
          specialization?: string | null
          staff_type?: string
          status?: string
          updated_at?: string
        }
        Update: {
          branch_id?: string | null
          created_at?: string
          created_by?: string | null
          department_id?: string | null
          hire_date?: string | null
          id?: string
          organization_id?: string
          person_id?: string
          position_id?: string | null
          qualification?: string | null
          specialization?: string | null
          staff_type?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_members_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "staff_members_organization_id_department_id_fkey"
            columns: ["organization_id", "department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "staff_members_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_members_organization_id_person_id_fkey"
            columns: ["organization_id", "person_id"]
            isOneToOne: true
            referencedRelation: "persons"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "staff_members_organization_id_position_id_fkey"
            columns: ["organization_id", "position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      student_discounts: {
        Row: {
          academic_year_id: string | null
          branch_id: string
          created_at: string
          created_by: string | null
          id: string
          kind: string
          organization_id: string
          reason: string
          status: string
          student_id: string
          updated_at: string
          value: number
        }
        ComputedFields: never
        Insert: {
          academic_year_id?: string | null
          branch_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind: string
          organization_id: string
          reason: string
          status?: string
          student_id: string
          updated_at?: string
          value: number
        }
        Update: {
          academic_year_id?: string | null
          branch_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          organization_id?: string
          reason?: string
          status?: string
          student_id?: string
          updated_at?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "student_discounts_organization_id_academic_year_id_fkey"
            columns: ["organization_id", "academic_year_id"]
            isOneToOne: false
            referencedRelation: "academic_years"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "student_discounts_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "student_discounts_organization_id_created_by_fkey"
            columns: ["organization_id", "created_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "student_discounts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_discounts_organization_id_student_id_fkey"
            columns: ["organization_id", "student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      student_guardians: {
        Row: {
          can_pickup: boolean
          created_at: string
          created_by: string | null
          guardian_id: string
          id: string
          is_primary: boolean
          lives_with: boolean
          organization_id: string
          relationship: string
          student_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          can_pickup?: boolean
          created_at?: string
          created_by?: string | null
          guardian_id: string
          id?: string
          is_primary?: boolean
          lives_with?: boolean
          organization_id: string
          relationship?: string
          student_id: string
          updated_at?: string
        }
        Update: {
          can_pickup?: boolean
          created_at?: string
          created_by?: string | null
          guardian_id?: string
          id?: string
          is_primary?: boolean
          lives_with?: boolean
          organization_id?: string
          relationship?: string
          student_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "student_guardians_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_guardians_organization_id_guardian_id_fkey"
            columns: ["organization_id", "guardian_id"]
            isOneToOne: false
            referencedRelation: "guardians"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "student_guardians_organization_id_student_id_fkey"
            columns: ["organization_id", "student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      student_invoices: {
        Row: {
          academic_term_id: string | null
          academic_year_id: string
          balance: number
          branch_id: string
          cancelled_reason: string | null
          created_at: string
          created_by: string | null
          currency_code: string
          discount_total: number
          due_date: string | null
          id: string
          idempotency_fingerprint: string | null
          idempotency_key: string | null
          invoice_number: string
          issued_on: string | null
          notes: string | null
          organization_id: string
          paid_total: number
          status: string
          student_id: string
          subtotal: number
          total: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academic_term_id?: string | null
          academic_year_id: string
          balance: number
          branch_id: string
          cancelled_reason?: string | null
          created_at?: string
          created_by?: string | null
          currency_code: string
          discount_total?: number
          due_date?: string | null
          id?: string
          idempotency_fingerprint?: string | null
          idempotency_key?: string | null
          invoice_number: string
          issued_on?: string | null
          notes?: string | null
          organization_id: string
          paid_total?: number
          status?: string
          student_id: string
          subtotal: number
          total: number
          updated_at?: string
        }
        Update: {
          academic_term_id?: string | null
          academic_year_id?: string
          balance?: number
          branch_id?: string
          cancelled_reason?: string | null
          created_at?: string
          created_by?: string | null
          currency_code?: string
          discount_total?: number
          due_date?: string | null
          id?: string
          idempotency_fingerprint?: string | null
          idempotency_key?: string | null
          invoice_number?: string
          issued_on?: string | null
          notes?: string | null
          organization_id?: string
          paid_total?: number
          status?: string
          student_id?: string
          subtotal?: number
          total?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "student_invoices_organization_id_academic_term_id_fkey"
            columns: ["organization_id", "academic_term_id"]
            isOneToOne: false
            referencedRelation: "academic_terms"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "student_invoices_organization_id_academic_year_id_fkey"
            columns: ["organization_id", "academic_year_id"]
            isOneToOne: false
            referencedRelation: "academic_years"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "student_invoices_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "student_invoices_organization_id_created_by_fkey"
            columns: ["organization_id", "created_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "student_invoices_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_invoices_organization_id_student_id_fkey"
            columns: ["organization_id", "student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      student_payments: {
        Row: {
          amount: number
          branch_id: string
          created_at: string
          id: string
          idempotency_fingerprint: string | null
          idempotency_key: string | null
          invoice_id: string
          method: string
          organization_id: string
          receipt_number: string
          received_by: string | null
          received_on: string
          reference: string | null
          status: string
          student_id: string
          updated_at: string
          void_reason: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          branch_id: string
          created_at?: string
          id?: string
          idempotency_fingerprint?: string | null
          idempotency_key?: string | null
          invoice_id: string
          method?: string
          organization_id: string
          receipt_number: string
          received_by?: string | null
          received_on?: string
          reference?: string | null
          status?: string
          student_id: string
          updated_at?: string
          void_reason?: string | null
        }
        Update: {
          amount?: number
          branch_id?: string
          created_at?: string
          id?: string
          idempotency_fingerprint?: string | null
          idempotency_key?: string | null
          invoice_id?: string
          method?: string
          organization_id?: string
          receipt_number?: string
          received_by?: string | null
          received_on?: string
          reference?: string | null
          status?: string
          student_id?: string
          updated_at?: string
          void_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "student_payments_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "student_payments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_payments_organization_id_invoice_id_fkey"
            columns: ["organization_id", "invoice_id"]
            isOneToOne: false
            referencedRelation: "student_invoices"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "student_payments_organization_id_received_by_fkey"
            columns: ["organization_id", "received_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "student_payments_organization_id_student_id_fkey"
            columns: ["organization_id", "student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      students: {
        Row: {
          admission_date: string | null
          branch_id: string
          created_at: string
          created_by: string | null
          id: string
          notes: string | null
          organization_id: string
          person_id: string
          previous_school: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          admission_date?: string | null
          branch_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          organization_id: string
          person_id: string
          previous_school?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          admission_date?: string | null
          branch_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          organization_id?: string
          person_id?: string
          previous_school?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "students_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "students_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "students_organization_id_person_id_fkey"
            columns: ["organization_id", "person_id"]
            isOneToOne: true
            referencedRelation: "persons"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      subjects: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          grade_level_id: string | null
          id: string
          name: string
          name_en: string | null
          organization_id: string
          stage_id: string | null
          status: string
          updated_at: string
          weekly_periods: number | null
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          grade_level_id?: string | null
          id?: string
          name: string
          name_en?: string | null
          organization_id: string
          stage_id?: string | null
          status?: string
          updated_at?: string
          weekly_periods?: number | null
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          grade_level_id?: string | null
          id?: string
          name?: string
          name_en?: string | null
          organization_id?: string
          stage_id?: string | null
          status?: string
          updated_at?: string
          weekly_periods?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "subjects_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subjects_organization_id_grade_level_id_fkey"
            columns: ["organization_id", "grade_level_id"]
            isOneToOne: false
            referencedRelation: "grade_levels"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "subjects_organization_id_stage_id_fkey"
            columns: ["organization_id", "stage_id"]
            isOneToOne: false
            referencedRelation: "education_stages"
            referencedColumns: ["organization_id", "id"]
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
      timetable_entries: {
        Row: {
          academic_term_id: string
          academic_year_id: string
          branch_id: string
          class_section_id: string
          created_at: string
          created_by: string | null
          day_of_week: number
          ends_at: string | null
          id: string
          note: string | null
          organization_id: string
          period: number
          room_id: string | null
          starts_at: string | null
          status: string
          subject_id: string
          teacher_staff_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academic_term_id: string
          academic_year_id: string
          branch_id: string
          class_section_id: string
          created_at?: string
          created_by?: string | null
          day_of_week: number
          ends_at?: string | null
          id?: string
          note?: string | null
          organization_id: string
          period: number
          room_id?: string | null
          starts_at?: string | null
          status?: string
          subject_id: string
          teacher_staff_id?: string | null
          updated_at?: string
        }
        Update: {
          academic_term_id?: string
          academic_year_id?: string
          branch_id?: string
          class_section_id?: string
          created_at?: string
          created_by?: string | null
          day_of_week?: number
          ends_at?: string | null
          id?: string
          note?: string | null
          organization_id?: string
          period?: number
          room_id?: string | null
          starts_at?: string | null
          status?: string
          subject_id?: string
          teacher_staff_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "timetable_entries_organization_id_academic_term_id_fkey"
            columns: ["organization_id", "academic_term_id"]
            isOneToOne: false
            referencedRelation: "academic_terms"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "timetable_entries_organization_id_academic_year_id_fkey"
            columns: ["organization_id", "academic_year_id"]
            isOneToOne: false
            referencedRelation: "academic_years"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "timetable_entries_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "timetable_entries_organization_id_class_section_id_fkey"
            columns: ["organization_id", "class_section_id"]
            isOneToOne: false
            referencedRelation: "class_sections"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "timetable_entries_organization_id_created_by_fkey"
            columns: ["organization_id", "created_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "timetable_entries_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timetable_entries_organization_id_room_id_fkey"
            columns: ["organization_id", "room_id"]
            isOneToOne: false
            referencedRelation: "timetable_rooms"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "timetable_entries_organization_id_subject_id_fkey"
            columns: ["organization_id", "subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "timetable_entries_organization_id_teacher_staff_id_fkey"
            columns: ["organization_id", "teacher_staff_id"]
            isOneToOne: false
            referencedRelation: "staff_members"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      timetable_rooms: {
        Row: {
          branch_id: string
          capacity: number | null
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
          branch_id: string
          capacity?: number | null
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
          branch_id?: string
          capacity?: number | null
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
            foreignKeyName: "timetable_rooms_organization_id_branch_id_fkey"
            columns: ["organization_id", "branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "timetable_rooms_organization_id_created_by_fkey"
            columns: ["organization_id", "created_by"]
            isOneToOne: false
            referencedRelation: "organization_memberships"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "timetable_rooms_organization_id_fkey"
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
      accept_invitations: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      add_role_permission: {
        Args: {
          _permission_key: string
          _role: string
        }
        Returns: undefined
      }
      advanced_report: {
        Args: {
          _branch?: string
          _from: string
          _kind: string
          _org: string
          _to: string
        }
        Returns: NonNullable<Json>
      }
      approve_attendance_session: {
        Args: {
          _session: string
        }
        Returns: undefined
      }
      approve_grade_assessment: {
        Args: {
          _assessment: string
        }
        Returns: undefined
      }
      archive_grade_assessment: {
        Args: {
          _assessment: string
          _reason: string
        }
        Returns: undefined
      }
      assign_manual_identifier: {
        Args: {
          _branch?: string
          _identifier: string
          _person?: string
          _scheme: string
        }
        Returns: string
      }
      academics_feature_enabled: {
        Args: {
          _org: string
        }
        Returns: boolean
      }
      assign_user_role: {
        Args: {
          _branch?: string
          _department?: string
          _membership: string
          _org: string
          _role: string
          _scope_type: string
        }
        Returns: string
      }
      attendance_feature_enabled: {
        Args: {
          _org: string
        }
        Returns: boolean
      }
      attendance_other_holder: {
        Args: {
          _branch: string
          _exclude: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      attendance_summary: {
        Args: {
          _branch?: string
          _from: string
          _org: string
          _section?: string
          _to: string
        }
        Returns: {
          absent_count: number
          attendance_rate: number
          excused_count: number
          late_count: number
          marked_count: number
          present_count: number
          student_id: string
        }[]
      }
      caller_email_confirmed: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      can_attendance: {
        Args: {
          _branch: string
          _org: string
          _perm: string
          _section: string
        }
        Returns: boolean
      }
      can_grades: {
        Args: {
          _assessment: string
          _branch: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      can_manage_guardian: {
        Args: {
          _guardian: string
        }
        Returns: boolean
      }
      can_manage_school_person: {
        Args: {
          _person: string
        }
        Returns: boolean
      }
      can_read_grades: {
        Args: {
          _assessment: string
          _branch: string
          _org: string
          _status: string
        }
        Returns: boolean
      }
      can_see_branch: {
        Args: {
          _branch: string
          _org: string
        }
        Returns: boolean
      }
      can_timetable: {
        Args: {
          _branch: string
          _entry: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      can_view_guardian: {
        Args: {
          _guardian: string
        }
        Returns: boolean
      }
      can_view_school_person: {
        Args: {
          _person: string
        }
        Returns: boolean
      }
      cancel_student_invoice: {
        Args: {
          _invoice: string
          _reason: string
        }
        Returns: undefined
      }
      claim_platform_admin: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      close_attendance_session: {
        Args: {
          _session: string
        }
        Returns: undefined
      }
      close_grade_assessment: {
        Args: {
          _assessment: string
        }
        Returns: undefined
      }
      correct_attendance_record: {
        Args: {
          _minutes?: number
          _note?: string
          _reason: string
          _record: string
          _status: string
        }
        Returns: string
      }
      correct_grade_score: {
        Args: {
          _note?: string
          _reason: string
          _score?: number
          _score_row: string
          _status: string
        }
        Returns: string
      }
      create_grade_assessment: {
        Args: {
          _date?: string
          _kind: string
          _max_score: number
          _org: string
          _section: string
          _subject: string
          _teacher?: string
          _term: string
          _title: string
          _weight: number
        }
        Returns: string
      }
      create_portal_link_invitation: {
        Args: {
          _expires_in_hours?: number
          _guardian_id?: string
          _link_kind: string
          _org: string
          _student_id?: string
        }
        Returns: NonNullable<Json>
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
      create_role: {
        Args: {
          _description?: string
          _key: string
          _name_ar: string
          _name_en: string
          _org: string
        }
        Returns: string
      }
      create_staff_member: {
        Args: {
          _branch: string
          _department?: string
          _email?: string
          _full_name: string
          _full_name_en?: string
          _gender?: string
          _hire_date?: string
          _org: string
          _phone?: string
          _position?: string
          _qualification?: string
          _scheme?: string
          _specialization?: string
          _staff_type?: string
        }
        Returns: string
      }
      create_student: {
        Args: {
          _branch: string
          _date_of_birth?: string
          _full_name: string
          _full_name_en?: string
          _gender?: string
          _guardian_email?: string
          _guardian_name?: string
          _guardian_phone?: string
          _national_id?: string
          _org: string
          _phone?: string
          _previous_school?: string
          _relationship?: string
          _scheme?: string
        }
        Returns: string
      }
      create_student_invoice: {
        Args: {
          _first_due?: string
          _idempotency_key?: string
          _installments?: number
          _interval_months?: number
          _issue?: boolean
          _lines: Json
          _notes?: string
          _org: string
          _student: string
          _term: string
          _year: string
        }
        Returns: string
      }
      current_membership: {
        Args: {
          _org: string
        }
        Returns: string
      }
      delete_attendance_session: {
        Args: {
          _session: string
        }
        Returns: undefined
      }
      delete_role: {
        Args: {
          _role: string
        }
        Returns: undefined
      }
      emit_notification: {
        Args: {
          _audience: string
          _body_ar: string
          _body_en: string
          _branch: string
          _dedupe_key: string
          _entity_id: string
          _entity_type: string
          _kind: string
          _link_path: string
          _membership: string
          _org: string
          _required_permission: string
          _role: string
          _severity: string
          _title_ar: string
          _title_en: string
        }
        Returns: string
      }
      emit_notification_upsert: {
        Args: {
          _audience: string
          _body_ar: string
          _body_en: string
          _branch: string
          _dedupe_key: string
          _entity_id: string
          _entity_type: string
          _kind: string
          _link_path: string
          _membership: string
          _org: string
          _required_permission: string
          _role: string
          _severity: string
          _title_ar: string
          _title_en: string
        }
        Returns: {
          id: string
          inserted: boolean
        }[]
      }
      expire_notifications: {
        Args: {
          _dedupe_keys: string[]
          _org: string
        }
        Returns: undefined
      }
      export_advanced_report: {
        Args: {
          _branch?: string
          _from: string
          _kind: string
          _org: string
          _to: string
        }
        Returns: NonNullable<Json>
      }
      feature_enabled_for_caller: {
        Args: {
          _feature: string
          _org: string
        }
        Returns: boolean
      }
      feature_in_current_plan: {
        Args: {
          _feature_key: string
          _org: string
        }
        Returns: boolean
      }
      finance_feature_enabled: {
        Args: {
          _org: string
        }
        Returns: boolean
      }
      finance_other_holder: {
        Args: {
          _branch: string
          _exclude: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      finance_summary: {
        Args: {
          _org: string
          _year?: string
        }
        Returns: NonNullable<Json>
      }
      generate_due_invoice_notifications: {
        Args: {
          _org: string
        }
        Returns: number
      }
      generate_identifier: {
        Args: {
          _branch?: string
          _department?: string
          _person?: string
          _scheme: string
        }
        Returns: string
      }
      global_search: {
        Args: {
          _limit?: number
          _org: string
          _q: string
        }
        Returns: {
          branch_id: string
          id: string
          kind: string
          link_path: string
          organization_id: string
          subtitle: string
          title: string
        }[]
      }
      grade_results: {
        Args: {
          _org: string
          _section: string
          _term: string
        }
        Returns: {
          absent_count: number
          excused_count: number
          percent: number
          scored_count: number
          student_id: string
          subject_id: string
          total_weight: number
        }[]
      }
      grades_feature_enabled: {
        Args: {
          _org: string
        }
        Returns: boolean
      }
      grades_other_holder: {
        Args: {
          _branch: string
          _exclude: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      grant_branch_access: {
        Args: {
          _branch: string
          _membership: string
          _org: string
        }
        Returns: undefined
      }
      grant_department_access: {
        Args: {
          _department: string
          _membership: string
          _org: string
        }
        Returns: undefined
      }
      grant_support_access: {
        Args: {
          _expires_at: string
          _grantee: string
          _org: string
          _reason: string
        }
        Returns: string
      }
      has_permission: {
        Args: {
          _branch?: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      has_permission_durable: {
        Args: {
          _branch?: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      has_permission_any: {
        Args: {
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      has_permission_any_raw: {
        Args: {
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      has_permission_any_not_denied: {
        Args: {
          _branch: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      has_permission_raw: {
        Args: {
          _branch?: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      has_permission_in_department: {
        Args: {
          _dept: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      has_permission_in_department_durable: {
        Args: {
          _dept: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      has_platform_permission: {
        Args: {
          _perm: string
        }
        Returns: boolean
      }
      has_support_access: {
        Args: {
          _org: string
        }
        Returns: boolean
      }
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
      is_assessment_teacher: {
        Args: {
          _assessment: string
          _org: string
        }
        Returns: boolean
      }
      is_homeroom_teacher: {
        Args: {
          _org: string
          _section: string
        }
        Returns: boolean
      }
      is_timetable_teacher: {
        Args: {
          _entry: string
          _org: string
        }
        Returns: boolean
      }
      issue_student_invoice: {
        Args: {
          _invoice: string
        }
        Returns: undefined
      }
      list_my_invitations: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      log_activity: {
        Args: {
          _activity: string
          _metadata?: Json
          _org: string
        }
        Returns: string
      }
      mark_all_notifications_read: {
        Args: {
          _org: string
        }
        Returns: number
      }
      membership_in_caller_scope: {
        Args: {
          _membership: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      membership_is_owner: {
        Args: {
          _membership: string
          _org: string
        }
        Returns: boolean
      }
      move_timetable_entry: {
        Args: {
          _day: number
          _entry: string
          _period: number
        }
        Returns: undefined
      }
      list_portal_account_links: {
        Args: {
          _guardian_id?: string
          _org: string
          _student_id?: string
        }
        Returns: NonNullable<Json>
      }
      my_context: {
        Args: Record<PropertyKey, never>
        Returns: NonNullable<Json>
      }
      my_portal_links: {
        Args: Record<PropertyKey, never>
        Returns: NonNullable<Json>
      }
      my_notifications: {
        Args: {
          _filter?: string
          _limit?: number
          _offset?: number
          _org: string
        }
        Returns: {
          archived_at: string
          audience: string
          body_ar: string
          body_en: string
          branch_id: string
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          kind: string
          link_path: string
          organization_id: string
          read_at: string
          severity: string
          title_ar: string
          title_en: string
        }[]
      }
      my_portal_page: {
        Args: {
          _org: string
        }
        Returns: NonNullable<Json>
      }
      my_org_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      my_permissions: {
        Args: {
          _org: string
        }
        Returns: {
          branch_ids: string[]
          denied_branch_ids: string[]
          org_wide: boolean
          permission_key: string
        }[]
      }
      my_unread_notifications: {
        Args: {
          _org: string
        }
        Returns: number
      }
      next_finance_number: {
        Args: {
          _org: string
          _prefix: string
        }
        Returns: string
      }
      normalize_arabic_search: {
        Args: {
          _v: string
        }
        Returns: string
      }
      notification_ttl: {
        Args: {
          _kind: string
        }
        Returns: string
      }
      notification_visible: {
        Args: {
          _n: {
            audience: string
            body_ar: string | null
            body_en: string | null
            branch_id: string | null
            created_at: string
            created_by: string | null
            dedupe_key: string | null
            entity_id: string | null
            entity_type: string | null
            expires_at: string | null
            id: string
            kind: string
            link_path: string | null
            organization_id: string
            recipient_membership_id: string | null
            recipient_role_id: string | null
            required_permission: string | null
            severity: string
            title_ar: string
            title_en: string
            updated_at: string
          }
        }
        Returns: boolean
      }
      notifications_feature_enabled: {
        Args: {
          _org: string
        }
        Returns: boolean
      }
      open_attendance_session: {
        Args: {
          _date: string
          _org: string
          _period?: number
          _section: string
          _subject?: string
          _teacher?: string
          _type?: string
        }
        Returns: string
      }
      org_assets_object_count: {
        Args: {
          _org: string
        }
        Returns: number
      }
      org_feature_enabled: {
        Args: {
          _feature: string
          _org: string
        }
        Returns: boolean
      }
      permission_authority_expires_at: {
        Args: {
          _branch?: string
          _org: string
          _perm: string
        }
        Returns: string
      }
      permission_denied_for_caller: {
        Args: {
          _branch?: string
          _org: string
          _perm: string
        }
        Returns: boolean
      }
      permission_feature: {
        Args: {
          _perm: string
        }
        Returns: string
      }
      person_in_caller_scope: {
        Args: {
          _org: string
          _perm: string
          _person: string
        }
        Returns: boolean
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
        Returns: NonNullable<Json>
      }
      platform_needs_setup: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      platform_organization_summary: {
        Args: {
          _org: string
        }
        Returns: NonNullable<Json>
      }
      plan_entitles_feature: {
        Args: {
          _feature: string
          _org: string
        }
        Returns: boolean
      }
      platform_set_organization_status: {
        Args: {
          _org: string
          _status: string
        }
        Returns: undefined
      }
      publish_grade_assessment: {
        Args: {
          _assessment: string
        }
        Returns: undefined
      }
      record_student_payment: {
        Args: {
          _amount: number
          _idempotency_key?: string
          _invoice: string
          _method?: string
          _received_on?: string
          _reference?: string
        }
        Returns: string
      }
      portal_target_grantable: {
        Args: {
          _guardian_id: string
          _link_kind: string
          _org: string
          _student_id: string
        }
        Returns: boolean
      }
      portal_target_manageable: {
        Args: {
          _guardian_id: string
          _link_kind: string
          _org: string
          _student_id: string
        }
        Returns: boolean
      }
      portal_target_valid: {
        Args: {
          _guardian_id: string
          _link_kind: string
          _org: string
          _student_id: string
        }
        Returns: boolean
      }
      portal_visible_student_ids: {
        Args: {
          _org: string
        }
        Returns: string[]
      }
      redeem_portal_link_invitation: {
        Args: {
          _code: string
        }
        Returns: NonNullable<Json>
      }
      redeem_registration_code: {
        Args: {
          _code: string
          _org: string
        }
        Returns: {
          person_id: string
          purpose: string
        }[]
      }
      refresh_attendance_notification: {
        Args: {
          _session: string
        }
        Returns: undefined
      }
      refresh_attendance_roster: {
        Args: {
          _session: string
        }
        Returns: undefined
      }
      refresh_invoice_notification: {
        Args: {
          _invoice: string
        }
        Returns: undefined
      }
      refresh_invoice_payments: {
        Args: {
          _invoice: string
        }
        Returns: undefined
      }
      remove_permission_override: {
        Args: {
          _override: string
        }
        Returns: undefined
      }
      remove_role_permission: {
        Args: {
          _permission_key: string
          _role: string
        }
        Returns: undefined
      }
      remove_timetable_entry: {
        Args: {
          _entry: string
        }
        Returns: undefined
      }
      remove_user_role: {
        Args: {
          _assignment: string
        }
        Returns: undefined
      }
      reopen_attendance_session: {
        Args: {
          _reason: string
          _session: string
        }
        Returns: undefined
      }
      reopen_grade_assessment: {
        Args: {
          _assessment: string
          _reason: string
        }
        Returns: undefined
      }
      repair_starter_role_widening: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      reports_feature_enabled: {
        Args: {
          _org: string
        }
        Returns: boolean
      }
      respond_to_invitation: {
        Args: {
          _accept: boolean
          _membership: string
        }
        Returns: string
      }
      require_finance_feature: {
        Args: {
          _org: string
        }
        Returns: undefined
      }
      revoke_portal_link_invitation: {
        Args: {
          _invitation: string
        }
        Returns: NonNullable<Json>
      }
      revoke_branch_access: {
        Args: {
          _branch: string
          _membership: string
          _org: string
        }
        Returns: undefined
      }
      revoke_department_access: {
        Args: {
          _department: string
          _membership: string
          _org: string
        }
        Returns: undefined
      }
      revoke_support_access: {
        Args: {
          _grantee: string
          _org: string
        }
        Returns: number
      }
      revoke_support_access_by_id: {
        Args: {
          _grant: string
        }
        Returns: number
      }
      role_is_editable: {
        Args: {
          _role: string
        }
        Returns: boolean
      }
      role_within_authority: {
        Args: {
          _branch?: string
          _org: string
          _role: string
        }
        Returns: boolean
      }
      role_within_durable_authority: {
        Args: {
          _branch?: string
          _org: string
          _role: string
        }
        Returns: boolean
      }
      sanitize_metadata: {
        Args: {
          _v: Json
        }
        Returns: NonNullable<Json>
      }
      sanitize_metadata_at: {
        Args: {
          _key: string
          _v: Json
        }
        Returns: Json
      }
      save_attendance: {
        Args: {
          _marks: Json
          _session: string
        }
        Returns: number
      }
      save_fee_item: {
        Args: {
          _amount: number
          _branch: string
          _category: string
          _code: string
          _grade_level: string
          _id: string
          _name: string
          _org: string
          _year: string
        }
        Returns: string
      }
      save_grade_scores: {
        Args: {
          _assessment: string
          _scores: Json
        }
        Returns: number
      }
      save_student_discount: {
        Args: {
          _id: string
          _kind: string
          _org: string
          _reason: string
          _student: string
          _value: number
          _year: string
        }
        Returns: string
      }
      save_timetable_entry: {
        Args: {
          _day: number
          _ends?: string
          _id: string
          _note?: string
          _org: string
          _period: number
          _room: string
          _section: string
          _starts?: string
          _subject: string
          _teacher: string
          _term: string
        }
        Returns: string
      }
      save_timetable_room: {
        Args: {
          _branch: string
          _capacity: number
          _code: string
          _id: string
          _name: string
          _org: string
        }
        Returns: string
      }
      send_notification: {
        Args: {
          _audience: string
          _body_ar: string
          _body_en: string
          _branch: string
          _link_path?: string
          _membership: string
          _org: string
          _role: string
          _severity?: string
          _title_ar: string
          _title_en: string
        }
        Returns: string
      }
      set_portal_account_link_status: {
        Args: {
          _link: string
          _status: string
        }
        Returns: NonNullable<Json>
      }
      set_discount_status: {
        Args: {
          _discount: string
          _status: string
        }
        Returns: undefined
      }
      set_fee_item_status: {
        Args: {
          _item: string
          _status: string
        }
        Returns: undefined
      }
      set_organization_feature: {
        Args: {
          _enabled: boolean
          _feature: string
          _org: string
        }
        Returns: undefined
      }
      set_membership_status: {
        Args: {
          _membership: string
          _status: string
        }
        Returns: undefined
      }
      set_notification_state: {
        Args: {
          _archived: boolean
          _notification: string
          _read: boolean
        }
        Returns: undefined
      }
      set_permission_override: {
        Args: {
          _branch?: string
          _effect: string
          _expires_at?: string
          _membership: string
          _org: string
          _permission_key: string
          _reason?: string
        }
        Returns: string
      }
      set_timetable_room_status: {
        Args: {
          _room: string
          _status: string
        }
        Returns: undefined
      }
      sync_organization_features:
        | {
            Args: {
              _org: string
              _plan_id: string
            }
            Returns: undefined
          }
        | {
            Args: {
              _org: string
            }
            Returns: undefined
          }
      timetable_entry_note: {
        Args: {
          _entry: string
        }
        Returns: string
      }
      timetable_feature_enabled: {
        Args: {
          _org: string
        }
        Returns: boolean
      }
      try_uuid: {
        Args: {
          _v: string
        }
        Returns: string
      }
      update_role: {
        Args: {
          _description?: string
          _name_ar: string
          _name_en: string
          _role: string
        }
        Returns: undefined
      }
      valid_contact: {
        Args: {
          _email: string
          _phone: string
        }
        Returns: boolean
      }
      void_student_payment: {
        Args: {
          _payment: string
          _reason: string
        }
        Returns: undefined
      }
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
