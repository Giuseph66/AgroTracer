import { Body, Controller, Get, HttpCode, Ip, Patch, Post, Req } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

import { Phone } from '../database/phone';
import { AuthService } from './auth.service';
import { AuthPrincipal } from './auth.types';
import { Public } from './public.decorator';

type Scoped = { user: AuthPrincipal };

class DeviceInfoDto {
  /** Gerado uma vez por instalação do app; dá sequência própria ao aparelho. */
  @IsOptional()
  @IsUUID()
  installationId?: string;

  /** Número do telefone (ANDROID_ID), para o bloqueio resistir à reinstalação. */
  @IsOptional()
  @Matches(/^[\w-]{8,64}$/)
  hardwareId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  model?: string;
}

class PairDto extends DeviceInfoDto {
  @Matches(/^\d{8}$/)
  code: string;
}

class ChangePasswordDto {
  @IsString({ message: 'informe a senha atual' })
  @MinLength(1, { message: 'informe a senha atual' })
  @MaxLength(200, { message: 'senha longa demais' })
  currentPassword: string;

  /** Mesma regra de quando o administrador cria a senha. */
  @IsString({ message: 'informe a senha nova' })
  @MinLength(8, { message: 'a senha nova precisa de pelo menos 8 caracteres' })
  @MaxLength(200, { message: 'senha longa demais' })
  newPassword: string;
}

class ProfileDto {
  @IsOptional()
  @IsString({ message: 'informe o nome' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @MinLength(2, { message: 'o nome precisa de pelo menos 2 letras' })
  @MaxLength(120, { message: 'nome longo demais' })
  name?: string;

  @Phone()
  phone?: string | null;
}

class PasswordDto {
  @IsString({ message: 'informe a senha' })
  @MinLength(1, { message: 'informe a senha' })
  @MaxLength(200, { message: 'senha longa demais' })
  password: string;
}

class CodeDto {
  @Matches(/^\d{6}$/, { message: 'o código tem 6 números' })
  code: string;
}

class DevLoginDto extends DeviceInfoDto {
  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'o código tem 6 números' })
  twoStepCode?: string;

  @IsOptional()
  @IsBoolean()
  web?: boolean;

  @IsEmail()
  email: string;

  @IsString()
  @MinLength(4)
  password: string;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Get('config')
  config() {
    return this.auth.config();
  }

  @Public()
  @Post('dev-login')
  devLogin(@Body() body: DevLoginDto, @Ip() ip: string) {
    return this.auth.devLogin(body.email, body.password, body, ip);
  }

  @Public()
  @Post('pair')
  @HttpCode(200)
  pair(@Body() body: PairDto, @Ip() ip: string) {
    return this.auth.pair(body.code, body, ip);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Req() request: { headers: { authorization: string } }) {
    return this.auth.refresh(request.headers.authorization.slice(7));
  }

  @Get('password')
  async password(@Req() request: { user?: AuthPrincipal }) {
    return { data: { canChange: await this.auth.canChangePassword(request.user!) } };
  }

  @Post('password')
  @HttpCode(200)
  changePassword(@Body() body: ChangePasswordDto, @Req() request: { user?: AuthPrincipal }) {
    return this.auth.changePassword(request.user!, body.currentPassword, body.newPassword);
  }

  @Patch('me')
  updateMe(@Body() body: ProfileDto, @Req() request: Scoped) {
    return this.auth.updateProfile(request.user, body);
  }

  @Post('sessions/end')
  @HttpCode(200)
  endSessions(@Req() request: Scoped) {
    return this.auth.endOtherSessions(request.user);
  }

  @Post('two-step/start')
  @HttpCode(200)
  startTwoStep(@Body() body: PasswordDto, @Req() request: Scoped) {
    return this.auth.startTwoStep(request.user, body.password);
  }

  @Post('two-step/confirm')
  @HttpCode(200)
  confirmTwoStep(@Body() body: CodeDto, @Req() request: Scoped) {
    return this.auth.confirmTwoStep(request.user, body.code);
  }

  @Post('two-step/disable')
  @HttpCode(200)
  disableTwoStep(@Body() body: PasswordDto, @Req() request: Scoped) {
    return this.auth.disableTwoStep(request.user, body.password);
  }

  @Get('me')
  me(@Req() request: { user?: AuthPrincipal }) {
    return { data: request.user ?? null };
  }
}
