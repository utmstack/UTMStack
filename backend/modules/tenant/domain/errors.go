package domain

import "errors"

var (
	ErrNotFound            = errors.New("tenant not found")
	ErrNameRequired        = errors.New("name is required")
	ErrStatusInvalid       = errors.New("status must be ACTIVE, SUSPENDED or TERMINATED")
	ErrAlreadyTerminated   = errors.New("tenant is terminated")
	ErrNotOwnTenant        = errors.New("only an administrator of this tenant may change its support access")
	ErrLimitNegative       = errors.New("a limit cannot be negative; omit it to fall back to the instance limit, or set 0 to deny the feature")
	ErrLimitInvalid        = errors.New("a limit must be a whole number, or null to remove it")
	ErrLimitExceedsLicense = errors.New("the limits handed out to tenants would exceed what this instance is licensed for")
	ErrDefaultTenant       = errors.New("the default tenant holds the platform plane and cannot be changed this way")
	ErrNotTerminated       = errors.New("tenant is not terminated")
)
