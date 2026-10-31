import { IsIn } from 'class-validator';

export class RespondOfferDto {
  @IsIn(['ACCEPTED', 'DECLINED'])
  status!: 'ACCEPTED' | 'DECLINED';
}
