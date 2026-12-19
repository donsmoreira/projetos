import type { BusinessDimension } from "../../types/businessDimension";
import { DIMENSION_LABELS } from "../../types/businessDimension";
import { getAccountPath } from "../../utils/accountTree";

import "./EntryDimensions.css";

type EntryDimensionsProps = {
  dimensions: BusinessDimension[];
  ids: (string | null | undefined)[];
};

/** Centro e unidade da conta, em letra menor embaixo da conta gerencial. */
function EntryDimensions({ dimensions, ids }: EntryDimensionsProps) {
  const items = ids
    .map(id => id ? dimensions.find(item => item.id === id) : undefined)
    .filter((item): item is BusinessDimension => Boolean(item));

  return items.map(item => (
    <small
      key={item.id}
      className="entry-dimension"
      title={`${DIMENSION_LABELS[item.kind].title}: ${getAccountPath(dimensions, item.id)}`}
    >
      {DIMENSION_LABELS[item.kind].title}: {item.name}
    </small>
  ));
}

export default EntryDimensions;
