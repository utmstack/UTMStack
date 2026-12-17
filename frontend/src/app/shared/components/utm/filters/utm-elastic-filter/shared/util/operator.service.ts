import {Injectable} from '@angular/core';
import {FILTER_OPERATORS} from '../../../../../../constants/filter-operators.const';
import {ElasticDataTypesEnum} from '../../../../../../enums/elastic-data-types.enum';
import {ElasticOperatorsEnum} from '../../../../../../enums/elastic-operators.enum';
import {ElasticSearchFieldInfoType} from '../../../../../../types/elasticsearch/elastic-search-field-info.type';
import {OperatorsType} from '../../../../../../types/filter/operators.type';

const IP_OPERATORS = new Set<ElasticOperatorsEnum>([
  ElasticOperatorsEnum.IS,
  ElasticOperatorsEnum.IS_NOT,
  ElasticOperatorsEnum.IS_ONE_OF,
  ElasticOperatorsEnum.IS_NOT_ONE_OF,
  ElasticOperatorsEnum.IN_CIDR,
  ElasticOperatorsEnum.NOT_IN_CIDR,
  ElasticOperatorsEnum.IS_BETWEEN,
  ElasticOperatorsEnum.IS_NOT_BETWEEN,
  ElasticOperatorsEnum.EXIST,
  ElasticOperatorsEnum.DOES_NOT_EXIST,
]);

const KEYWORD_OPERATORS = new Set<ElasticOperatorsEnum>([
  ElasticOperatorsEnum.IS,
  ElasticOperatorsEnum.IS_NOT,
  ElasticOperatorsEnum.IS_ONE_OF,
  ElasticOperatorsEnum.IS_NOT_ONE_OF,
  ElasticOperatorsEnum.CONTAIN,
  ElasticOperatorsEnum.DOES_NOT_CONTAIN,
  ElasticOperatorsEnum.CONTAIN_ONE_OF,
  ElasticOperatorsEnum.DOES_NOT_CONTAIN_ONE_OF,
  ElasticOperatorsEnum.START_WITH,
  ElasticOperatorsEnum.NOT_START_WITH,
  ElasticOperatorsEnum.ENDS_WITH,
  ElasticOperatorsEnum.NOT_ENDS_WITH,
  ElasticOperatorsEnum.EXIST,
  ElasticOperatorsEnum.DOES_NOT_EXIST,
]);

const TEXT_OPERATORS = new Set<ElasticOperatorsEnum>([
  ElasticOperatorsEnum.IS,
  ElasticOperatorsEnum.IS_NOT,
  ElasticOperatorsEnum.IS_ONE_OF,
  ElasticOperatorsEnum.IS_NOT_ONE_OF,
  ElasticOperatorsEnum.CONTAIN,
  ElasticOperatorsEnum.DOES_NOT_CONTAIN,
  ElasticOperatorsEnum.CONTAIN_ONE_OF,
  ElasticOperatorsEnum.DOES_NOT_CONTAIN_ONE_OF,
  ElasticOperatorsEnum.EXIST,
  ElasticOperatorsEnum.DOES_NOT_EXIST,
]);

const RANGE_OPERATORS = new Set<ElasticOperatorsEnum>([
  ElasticOperatorsEnum.IS,
  ElasticOperatorsEnum.IS_NOT,
  ElasticOperatorsEnum.IS_ONE_OF,
  ElasticOperatorsEnum.IS_NOT_ONE_OF,
  ElasticOperatorsEnum.IS_BETWEEN,
  ElasticOperatorsEnum.IS_NOT_BETWEEN,
  ElasticOperatorsEnum.EXIST,
  ElasticOperatorsEnum.DOES_NOT_EXIST,
]);

const BASIC_OPERATORS = new Set<ElasticOperatorsEnum>([
  ElasticOperatorsEnum.IS,
  ElasticOperatorsEnum.IS_NOT,
  ElasticOperatorsEnum.EXIST,
  ElasticOperatorsEnum.DOES_NOT_EXIST,
]);

const NUMERIC_AND_DATE_TYPES = new Set<string>([
  ElasticDataTypesEnum.LONG,
  ElasticDataTypesEnum.INTEGER,
  ElasticDataTypesEnum.SHORT,
  ElasticDataTypesEnum.BYTE,
  ElasticDataTypesEnum.FLOAT,
  ElasticDataTypesEnum.DOUBLE,
  ElasticDataTypesEnum.NUMBER,
  ElasticDataTypesEnum.DATE,
]);

@Injectable({
  providedIn: 'root'
})
export class OperatorService {

  getOperators(field: ElasticSearchFieldInfoType, _operators?: OperatorsType[]): OperatorsType[] {
    if (!field) {
      return FILTER_OPERATORS.filter(op => BASIC_OPERATORS.has(op.operator));
    }

    const fieldName = field.name || '';
    const fieldType = field.type;
    let allowed: Set<ElasticOperatorsEnum>;

    if (fieldName.endsWith('.keyword') || fieldType === ElasticDataTypesEnum.KEYWORD || fieldType === ElasticDataTypesEnum.FLATTENED) {
      allowed = KEYWORD_OPERATORS;
    } else if (fieldType === ElasticDataTypesEnum.IP) {
      allowed = IP_OPERATORS;
    } else if (fieldType === ElasticDataTypesEnum.TEXT || fieldType === ElasticDataTypesEnum.STRING) {
      allowed = TEXT_OPERATORS;
    } else if (NUMERIC_AND_DATE_TYPES.has(fieldType)) {
      allowed = RANGE_OPERATORS;
    } else {
      allowed = BASIC_OPERATORS;
    }

    return FILTER_OPERATORS.filter(op => allowed.has(op.operator));
  }
}
