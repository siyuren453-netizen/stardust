import { createFileRoute } from "@tanstack/react-router";

import { IssuesPage } from "../components/issue/IssuesPage";
import { OptionalFeatureOffPage } from "../components/OptionalFeatureOffPage";
import { useOptionalFeatureEnabled } from "../components/optionalFeatures";
import { issuesSearchFromUrl } from "../components/issue/issuesSearch.logic";

export const Route = createFileRoute("/_chat/issues")({
  validateSearch: issuesSearchFromUrl,
  component: function IssuesRoutePage() {
    return useOptionalFeatureEnabled("issues") ? (
      <IssuesPage />
    ) : (
      <OptionalFeatureOffPage feature="Issues" />
    );
  },
});
