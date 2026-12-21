# Madrasti School Management

Build me an iPhone and Android app for MASTER DEVELOPMENT PROMPT



MADRASTI – CORE SaaS FOUNDATION



Release 1.0 | Phase One



Act as a Senior Software Architect, Senior Full-Stack Engineer, Database Architect, SaaS Security Engineer, and UI/UX Designer.



Your task is to build the first production-oriented foundation of a commercial SaaS platform named:



مدرستي | Madrasti

School Management SaaS Platform



This is a multi-tenant school management platform designed initially for Sudan, with future expansion to international markets, multiple countries, currencies, languages, and educational organizations.



Do not build a simple school dashboard or a static prototype.



Build a real, modular, secure, scalable software foundation with a properly structured database, authentication, organization isolation, branch management, dynamic permissions, and administrative interfaces.



---



1. PROJECT OBJECTIVE



Build the first development release:



CORE SaaS FOUNDATION



The platform must support:



1. Multiple independent educational organizations.

2. Multiple branches per organization.

3. Independent organization settings.

4. Central platform administration.

5. Organization owner accounts.

6. User memberships and role assignments.

7. Dynamic role and permission management.

8. Branch-level access control.

9. Centralized identity management.

10. Configurable registration number generation.

11. Audit logging.

12. Subscription plans and organization subscription management.

13. Arabic-first RTL interface with English support.



The architecture must support adding academic, financial, HR, student, teacher, parent, and other modules later without redesigning the core.



2. REQUIRED TECHNOLOGY STACK



Frontend



- React 19+ (use a currently compatible stable version).

- TypeScript.

- Vite.

- Tailwind CSS.

- shadcn/ui.

- React Router.

- Zustand.

- TanStack Query.

- React Hook Form.

- Zod.

- Lucide Icons.

- i18next.



Backend



- Supabase.

- PostgreSQL.

- Supabase Auth.

- Supabase Storage.

- Supabase Edge Functions when appropriate.

- PostgreSQL Row Level Security (RLS).

- Database migrations.



Development Architecture



- pnpm workspaces.

- Turborepo.

- Modular Monolith.

- Shared TypeScript packages.

- Strict TypeScript.

- ESLint and Prettier.



Use stable, compatible package versions and avoid unnecessary dependencies.



Do not expose Supabase service-role keys in client applications.



3. MONOREPO STRUCTURE



Create the following structure:



madrasti/

apps/

admin-web/

platform-web/

mobile/



packages/

shared-types/

validation/

permissions/

api-client/

business-rules/

localization/

design-system/



supabase/

migrations/

functions/

seed/

tests/



docs/

SRS.md

ARCHITECTURE.md

DATABASE.md

SECURITY.md

API.md

DEVELOPMENT.md



package.json

pnpm-workspace.yaml

turbo.json

README.md

.env.example

.gitignore



The first implementation must prioritize the web administration interfaces and backend foundation.



The mobile application directory should have a valid Expo React Native TypeScript foundation, but do not attempt to implement all mobile features in Phase One.



4. MULTI-TENANT ARCHITECTURE



Use:



Shared PostgreSQL Database + Shared Schema + Tenant Isolation.



Every organization-owned record must be associated with an organization_id.



The platform must support:



- Independent organizations.

- Multiple branches per organization.

- Independent organization settings.

- Independent organization memberships.

- Independent roles and permissions.

- Organization-specific registration configurations.

- Organization-specific branding.

- Organization-specific country, currency, language, and timezone.



Security is mandatory.



Never trust organization_id received from the frontend.



Derive the user's organization membership and permitted access from authenticated identity and validated database relationships.



Implement RLS for every tenant-owned table.



Use secure database constraints to prevent cross-organization relationships.



Create automated tests proving that one organization cannot access another organization's data.



5. PLATFORM ADMINISTRATION



Build a dedicated Platform Super Admin interface.



Required sections:



Dashboard



- Total organizations.

- Active organizations.

- Suspended organizations.

- Active subscriptions.

- Expiring subscriptions.

- Total registered platform users.

- Organization growth statistics.

- Platform activity overview.



Use real database data, not hardcoded demo statistics.



Organization Management



- Create organization.

- Edit organization.

- View organization details.

- Activate organization.

- Suspend organization.

- Archive organization.

- Assign subscription plan.

- Manage organization limits.

- View organization branches.

- View organization membership counts.



Subscription Management



Create a basic subscription management foundation.



Tables and functionality:



- Subscription plans.

- Organization subscriptions.

- Subscription periods.

- Subscription status.

- Plan limits.

- Feature entitlements.

- Subscription invoices as a future billing foundation.



Do not integrate real payment gateways in this phase.



Platform Settings



- Platform name.

- Logo.

- Default language.

- Supported countries.

- Supported currencies.

- Default timezone.

- Registration defaults.



Platform administration must be isolated from normal organization administration.



Platform Super Admin must not automatically gain unrestricted access to student or financial records belonging to customers. Any exceptional support access must be explicit, time-limited, authorized, and audited.



6. ORGANIZATION ADMINISTRATION



Build a dedicated organization administration dashboard.



The organization owner must be able to:



- View organization information.

- Edit organization profile.

- Upload logo.

- Configure country.

- Configure currency.

- Configure timezone.

- Configure preferred language.

- Manage branches.

- Create and manage departments.

- Manage organization members.

- Assign user roles.

- Configure organization registration schemes.

- View audit activity.

- View subscription details.

- Manage enabled platform modules.



Organization administration must never expose another organization's data.



7. BRANCH MANAGEMENT



Create full branch management functionality.



Fields:



- Branch ID.

- Organization ID.

- Branch name.

- Branch code.

- Address.

- Contact number.

- Email.

- Manager.

- Status.

- Created date.



Features:



- Create branch.

- Update branch.

- Activate/deactivate branch.

- Archive branch.

- Assign branch manager.

- Configure branch access.

- Display branch statistics.

- Filter data by branch.



A branch code must be unique within its organization.



8. IDENTITY AND USER MANAGEMENT



Separate these concepts:



1. Person profile.

2. Authentication account.

3. Organization membership.

4. Role assignment.

5. Permission scope.



Create a centralized person profile system.



A person may exist without an application account.



A person may have multiple relationships with the organization.



An authentication account may be linked to organization memberships according to validated account policies.



Implement:



- Person profiles.

- User accounts.

- Organization memberships.

- Membership status.

- User invitations.

- Account activation.

- Account suspension.

- User role assignments.

- Branch access assignments.



Do not create student or teacher business modules yet. Prepare the identity foundation for them.



9. DYNAMIC RBAC PERMISSION ENGINE



This is one of the most important components.



Never hardcode business roles as the only source of authorization.



Build a dynamic permission system.



Support:



- Platform roles.

- Organization roles.

- Custom roles.

- Multiple roles per user.

- Permission assignment.

- Permission revocation.

- Branch scopes.

- Department scopes.

- Organization-wide scopes.

- Individual permission overrides.



Initial permissions:



organizations.view

organizations.update

organizations.manage



branches.view

branches.create

branches.update

branches.archive



users.view

users.create

users.update

users.suspend

users.assign_roles



roles.view

roles.create

roles.update

roles.delete

roles.assign_permissions



permissions.view

permissions.manage



registration.view

registration.configure

registration.generate

registration.import



subscriptions.view

subscriptions.manage



audit_logs.view



Every protected operation must validate permissions on the backend.



The frontend must dynamically render navigation, pages, buttons, and actions according to the user's effective permissions.



RLS policies must enforce data-level access.



Never assume that hiding a button provides security.



10. REGISTRATION NUMBER ENGINE



Create a reusable registration identifier engine.



Support:



- Custom prefix.

- Custom suffix.

- Academic year component.

- Branch code component.

- Department code component.

- Sequence length.

- Starting number.

- Automatic numbering.

- Manual assignment.

- Bulk import foundation.

- Active/inactive configuration.

- Sequence reset policies.



Example:



STD-2027-01-00001



The format must be configurable.



Create the following database foundation:



- identifier_schemes

- identifier_sequences

- issued_identifiers

- registration_codes



Use database transactions and concurrency-safe sequence generation.



Distinguish permanent person identifiers from public registration numbers and temporary registration codes.



11. DATABASE DESIGN



Create version-controlled SQL migrations.



Required initial tables:



Platform:



- organizations

- organization_settings

- branches

- subscription_plans

- subscriptions

- platform_features

- organization_features

- usage_metrics



Identity:



- persons

- user_accounts

- organization_memberships

- roles

- permissions

- role_permissions

- user_roles

- user_permission_overrides

- user_branch_access

- user_department_access



Registration:



- identifier_schemes

- identifier_sequences

- issued_identifiers

- registration_codes



Organization:



- departments

- positions



Infrastructure:



- audit_logs

- activity_logs

- devices



Every tenant-owned table must have organization_id.



Use:



- UUID primary keys.

- Foreign keys.

- Unique constraints.

- Composite constraints where necessary.

- Indexes.

- Timestamps.

- JSONB only for flexible metadata and configuration.

- Soft archiving where appropriate.



Avoid duplicating person data.



Prevent cross-tenant foreign key relationships using appropriate composite foreign keys.



Create an ERD and document every table and its relationships.



12. AUDIT LOGGING



Create a robust audit logging foundation.



Track:



- User creation.

- Organization creation.

- Organization updates.

- Branch creation and updates.

- Role creation.

- Permission changes.

- User role assignments.

- Membership suspension.

- Subscription changes.

- Registration configuration changes.

- Sensitive administrative actions.



Each audit event should include:



- Actor user ID.

- Organization ID when applicable.

- Action.

- Entity type.

- Entity ID.

- Timestamp.

- Safe metadata.

- Request/correlation ID.



Never log passwords, authentication tokens, private keys, or other secrets.



Audit logs must not be editable through ordinary application operations.



13. USER INTERFACE AND DESIGN SYSTEM



The product must look like a professional commercial SaaS platform.



Brand name:



مدرستي

Madrasti



Design direction:



- Modern enterprise SaaS.

- Clean and sophisticated.

- Arabic-first.

- Full RTL support.

- English LTR support.

- Responsive layouts.

- Light and dark modes.

- Consistent spacing.

- Professional typography.

- Clear visual hierarchy.

- Minimal unnecessary animation.

- High-quality forms and tables.

- Accessible components.

- Excellent mobile web responsiveness.



Use a professional educational identity.



Suggested palette:



- Deep navy.

- Modern blue.

- Soft neutral backgrounds.

- Carefully selected green for successful states.

- Amber for warnings.

- Red for errors.



Do not use excessive gradients or decorative elements.



Required interfaces



Platform:



1. Login.

2. Platform dashboard.

3. Organizations list.

4. Organization details.

5. Create organization.

6. Subscription plans.

7. Subscriptions.

8. Platform settings.

9. Platform audit logs.



Organization:



1. Organization dashboard.

2. Organization profile.

3. Branch management.

4. Department management.

5. Users and memberships.

6. Roles management.

7. Permission builder.

8. Registration number settings.

9. Organization settings.

10. Subscription information.

11. Audit logs.



Use Arabic sample content in the interface, with complete English translations.



Do not create dead-end navigation items.



14. LOCALIZATION AND INTERNATIONALIZATION



Default language: Arabic.



Default interface direction: RTL.



Support English as an additional language.



Prepare for additional languages.



Do not hardcode Arabic or English labels throughout components.



Use localization keys.



Prepare organization settings for:



- Country.

- Currency.

- Locale.

- Timezone.

- Date format.

- Number format.

- Language.



Sudan is the initial target market.



Do not hardcode SDG as the only supported currency.



15. SECURITY REQUIREMENTS



Implement:



- Supabase Auth.

- RLS.

- Server-side authorization.

- Secure session handling.

- Protected Storage.

- Input validation.

- Rate limiting where appropriate.

- Secure administrative functions.

- Audit logging.

- Least-privilege access.

- Tenant isolation tests.



Do not expose service-role keys in frontend environment variables.



Do not create a fake authentication system.



Do not bypass RLS to make the interface work.



Do not allow users to assign roles with permissions exceeding their own authority.



16. TESTING



Write real automated tests for:



- Authentication.

- Organization creation.

- Organization isolation.

- Branch isolation.

- Membership validation.

- Permission evaluation.

- Role assignment.

- Permission overrides.

- Identifier sequence concurrency.

- Audit logging.

- Subscription limits.



Use Supabase test environments and database tests where possible.



Include tests for malicious requests attempting to access other tenants.



17. DEVELOPMENT RULES



Follow these rules strictly:



1. Inspect the existing repository before making changes.

2. Preserve existing working code unless changes are necessary.

3. Create a detailed implementation plan.

4. Implement real functionality, not mock interfaces.

5. Use modular architecture.

6. Keep business logic outside presentation components.

7. Use typed API contracts.

8. Validate all forms using Zod.

9. Handle errors and loading states.

10. Use pagination for large tables.

11. Add database indexes.

12. Use SQL migrations.

13. Document environment variables.

14. Never expose secrets.

15. Never disable security checks to solve development errors.

16. Do not invent Supabase credentials or claim deployment without actually performing it.

17. Run type checking, linting, builds, and tests.

18. Fix errors before marking tasks complete.

19. Document incomplete work and external dependencies.

20. Do not claim a feature is complete unless it has been implemented and verified.



18. DEFINITION OF DONE



Phase One is complete only when:



- The project builds successfully.

- The database migrations run successfully.

- Platform authentication works.

- Organizations can be created.

- Organization owners can access their own dashboard.

- Multiple branches can be created.

- Users and memberships can be managed.

- Custom roles can be created.

- Permissions can be assigned dynamically.

- Branch scopes are enforced.

- Registration numbering configuration works.

- Audit events are recorded.

- Subscription plans can be configured.

- Tenant isolation tests pass.

- Platform and organization interfaces are functional.

- Arabic RTL and English LTR both work.

- Documentation is updated.



19. EXECUTION INSTRUCTIONS



Start by inspecting the repository and available Supabase configuration.



Then:



STEP 1: Report the existing project state and identify missing prerequisites.



STEP 2: Create the architecture and database implementation plan.



STEP 3: Create the Monorepo structure.



STEP 4: Implement database migrations and security policies.



STEP 5: Implement authentication and organization membership.



STEP 6: Implement the permission engine.



STEP 7: Implement organization and branch management.



STEP 8: Implement registration number configuration.



STEP 9: Implement the platform administration dashboard.



STEP 10: Implement the organization administration dashboard.



STEP 11: Implement audit logging and subscription foundations.



STEP 12: Run all tests, type checks, and production builds.



Work incrementally and maintain a progress checklist.



If a required Supabase project or credential is unavailable, continue implementing the local code and migrations, and clearly identify what requires user configuration.



Do not stop after generating a plan or UI mockup.



Build the actual working Phase One foundation.



Final deliverables:



- Working source code.

- Database migrations.

- RLS policies.

- Automated tests.

- Environment example.

- ERD.

- Architecture documentation.

- Security documentation.

- Development instructions.

- Completion report with implemented features and outstanding issues.



PROJECT NAME: مدرستي | MADRASTI



PHASE: 01 – CORE SaaS FOUNDATION



Build it as a serious, secure, production-oriented commercial SaaS product.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/17513186-9e94-4d05-a334-52afb657e79d).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
