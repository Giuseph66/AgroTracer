import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { AnchorModule } from './anchor/anchor.module';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { AreasModule } from './areas/areas.module';
import { AnimalsModule } from './animals/animals.module';
import { CatalogModule } from './catalog/catalog.module';
import { DatabaseModule } from './database/database.module';
import { DevicesModule } from './devices/devices.module';
import { EventsModule } from './events/events.module';
import { ShipmentsModule } from './shipments/shipments.module';
import { ManagementModule } from './management/management.module';
import { ReportsModule } from './reports/reports.module';
import { DocumentsModule } from './documents/documents.module';
import { RegistryModule } from './registry/registry.module';
import { GtaModule } from './gta/gta.module';
import { HealthModule } from './health/health.module';
import { OrganizationModule } from './organization/organization.module';
import { ReproductionModule } from './reproduction/reproduction.module';
import { SlaughterModule } from './slaughter/slaughter.module';
import { PlatformModule } from './platform/platform.module';
import { AlertsModule } from './alerts/alerts.module';
import { SettingsModule } from './settings/settings.module';
import { TrackingModule } from './tracking/tracking.module';
import { FieldModule } from './field/field.module';
import { NoticesModule } from './notices/notices.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { TroughModule } from './trough/trough.module';
import { MeModule } from './me/me.module';
import { InsightsModule } from './insights/insights.module';
import { PlansModule } from './plans/plans.module';
import { LiveModule } from './live/live.module';
import { TasksModule } from './tasks/tasks.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    AuthModule,
    AdminModule,
    DatabaseModule,
    EventsModule,
    CatalogModule,
    AreasModule,
    ShipmentsModule,
    ReportsModule,
    AnimalsModule,
    AnchorModule,
    DevicesModule,
    ManagementModule,
    DocumentsModule,
    RegistryModule,
    GtaModule,
    HealthModule,
    OrganizationModule,
    ReproductionModule,
    SlaughterModule,
    AlertsModule,
    NoticesModule,
    FieldModule,
    OnboardingModule,
    PlatformModule,
    SettingsModule,
    TroughModule,
    TrackingModule,
    MeModule,
    InsightsModule,
    LiveModule,
    TasksModule,
    PlansModule,
  ],
})
export class AppModule {}
