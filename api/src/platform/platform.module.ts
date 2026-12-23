import { Module } from '@nestjs/common';

import { PlansController } from './plans.controller';
import { PlatformController } from './platform.controller';
import { ReleaseController } from './release';

@Module({ controllers: [PlatformController, PlansController, ReleaseController] })
export class PlatformModule {}
