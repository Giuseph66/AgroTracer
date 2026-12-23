import { Module } from '@nestjs/common';

import { AnnouncementsController, PlatformAnnouncementsController } from './announcements';
import { BillingController, PlatformBillingController } from './billing';
import { HelpController, PlatformHelpController } from './help';
import { PlansController } from './plans.controller';
import { PlatformController } from './platform.controller';
import { ReleaseController } from './release';

@Module({ controllers: [PlatformController, PlansController, ReleaseController,
  PlatformAnnouncementsController, AnnouncementsController,
  PlatformHelpController, HelpController,
  PlatformBillingController, BillingController] })
export class PlatformModule {}
