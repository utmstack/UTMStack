package docker

import "testing"

func TestImageTag(t *testing.T) {
	cases := []struct {
		name  string
		image string
		want  string
	}{
		{
			name:  "tag with digest",
			image: "ghcr.io/utmstack/utmstack/event-processor:v11.4.8@sha256:deadbeef",
			want:  "v11.4.8",
		},
		{
			name:  "tag without digest",
			image: "ghcr.io/utmstack/utmstack/event-processor:v11.4.8",
			want:  "v11.4.8",
		},
		{
			name:  "registry with port and tag and digest",
			image: "registry.internal:5000/utmstack/event-processor:v11.4.8@sha256:deadbeef",
			want:  "v11.4.8",
		},
		{
			name:  "registry with port and tag without digest",
			image: "registry.internal:5000/utmstack/event-processor:v11.4.8",
			want:  "v11.4.8",
		},
		{
			name:  "registry with port and no tag",
			image: "registry.internal:5000/utmstack/event-processor",
			want:  "",
		},
		{
			name:  "registry with port and digest only",
			image: "registry.internal:5000/utmstack/event-processor@sha256:deadbeef",
			want:  "",
		},
		{
			name:  "digest only without tag",
			image: "ghcr.io/utmstack/utmstack/event-processor@sha256:deadbeef",
			want:  "",
		},
		{
			name:  "unqualified image with tag",
			image: "event-processor:v11.4.8",
			want:  "v11.4.8",
		},
		{
			name:  "empty",
			image: "",
			want:  "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := imageTag(tc.image); got != tc.want {
				t.Fatalf("imageTag(%q) = %q, want %q", tc.image, got, tc.want)
			}
		})
	}
}
