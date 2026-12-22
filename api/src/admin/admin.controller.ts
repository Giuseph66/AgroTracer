import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';

import { RequirePermission } from '../auth/permission.decorator';
import { ROLE_CODES } from '../auth/policy.service';
import { AuthPrincipal } from '../auth/auth.types';
import { Phone } from '../database/phone';
import { AdminService } from './admin.service';

class CreateUserDto {
  @IsString()
  @MinLength(2)
  name: string;

  /** Sem e-mail e senha, a pessoa entra só pelo código do celular. */
  @ValidateIf((body: CreateUserDto) => body.email !== undefined || body.password !== undefined)
  @IsEmail()
  email?: string;

  @ValidateIf((body: CreateUserDto) => body.email !== undefined || body.password !== undefined)
  @IsString()
  @MinLength(8)
  password?: string;

  @Phone()
  phone?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @IsIn(ROLE_CODES, { each: true })
  roles: string[];

  /** Fazendas em que trabalha; vazio = todas. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  propertyIds?: string[];
}

class UpdateUserDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MinLength(8)
  password?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status?: 'ACTIVE' | 'SUSPENDED';

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(ROLE_CODES, { each: true })
  roles?: string[];

  @Phone()
  phone?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  propertyIds?: string[];

  /** Perdeu o celular da verificação: volta a entrar só com a senha. */
  @IsOptional()
  @IsBoolean()
  resetTwoStep?: boolean;
}

@Controller('admin')
@RequirePermission('users.manage')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('roles')
  roles(@Req() request: { user: AuthPrincipal }) {
    return { data: this.admin.roles(request.user) };
  }

  @Get('users')
  async users(@Req() request: { user: AuthPrincipal }) {
    return { data: await this.admin.users(request.user) };
  }

  @Post('users')
  async create(
    @Req() request: { user: AuthPrincipal },
    @Body() body: CreateUserDto,
  ) {
    return { data: await this.admin.create(request.user, body) };
  }

  @Patch('users/:userId')
  async update(
    @Req() request: { user: AuthPrincipal },
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() body: UpdateUserDto,
  ) {
    return { data: await this.admin.update(request.user, userId, body) };
  }

  /** Código de 8 números para a pessoa entrar no celular sem digitar senha. */
  @Post('users/:userId/pairing-code')
  async pairingCode(
    @Req() request: { user: AuthPrincipal },
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    return { data: await this.admin.pairingCode(request.user, userId) };
  }
}
