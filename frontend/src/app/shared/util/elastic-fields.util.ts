import {ElasticDataTypesEnum} from '../enums/elastic-data-types.enum';
import {ElasticSearchFieldInfoType} from '../types/elasticsearch/elastic-search-field-info.type';

export function resolveIcon(field: ElasticSearchFieldInfoType): string {
  switch (field.type) {
    case ElasticDataTypesEnum.TEXT:
    case ElasticDataTypesEnum.KEYWORD:
    case ElasticDataTypesEnum.FLATTENED:
      return 'icon-text-color';
    case ElasticDataTypesEnum.LONG:
    case ElasticDataTypesEnum.INTEGER:
    case ElasticDataTypesEnum.SHORT:
    case ElasticDataTypesEnum.BYTE:
    case ElasticDataTypesEnum.FLOAT:
    case ElasticDataTypesEnum.DOUBLE:
    case ElasticDataTypesEnum.NUMBER:
      return 'icon-hash';
    case ElasticDataTypesEnum.DATE:
      return 'icon-calendar52';
    case ElasticDataTypesEnum.OBJECT:
      return 'icon-circle-css';
    case ElasticDataTypesEnum.BOOLEAN:
      return 'icon-split';
    default:
      return 'icon-question3';
  }
}
