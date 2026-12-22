import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { OnboardingController } from './onboarding.controller';

@Module({ imports: [DatabaseModule], controllers: [OnboardingController] })
export class OnboardingModule {}
