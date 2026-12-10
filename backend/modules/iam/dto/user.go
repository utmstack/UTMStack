package dto

import (
	"fmt"
	"regexp"
	"time"

	"unicode"
	"unicode/utf8"
)

var emailRegex = regexp.MustCompile(`^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$`)

type PageInfo struct {
	Page       int   `json:"page"`
	PageSize   int   `json:"page_size"`
	TotalItems int64 `json:"total_items"`
	TotalPages int   `json:"total_pages"`
	HasNext    bool  `json:"has_next"`
	HasPrev    bool  `json:"has_prev"`
}


type CreateUserRequest struct {
	Email     string   `json:"email" binding:"required,email"`
	Name      string   `json:"name,omitempty"`
	LangKey   string   `json:"lang_key,omitempty"`
	RoleNames []string `json:"role_names,omitempty"`
	Password  *string  `json:"password,omitempty"`
}

func checkEmail(email string) bool{
	return emailRegex.MatchString(email)
}

func (self *CreateUserRequest) CheckValidEmail() bool {
	return checkEmail(self.Email)
}


func (self *CreateUserRequest) CheckValidPassword() error {

	if self.Password==nil {
		return fmt.Errorf("no password")
	}

	password := *self.Password

	if !utf8.ValidString(password) {
		return fmt.Errorf("password contains invalid UTF-8")
	}

	passwordRunes := []rune(password)

	if len(passwordRunes) < 8 {
		return fmt.Errorf("password must have at least 8 characters")
	}

	var (
		hasUpper   bool
		hasLower   bool
		hasSpecial bool
	)

	for _, r := range passwordRunes {
		switch {
		case unicode.IsUpper(r):
			hasUpper = true

		case unicode.IsLower(r):
			hasLower = true

		case unicode.IsLetter(r) || unicode.IsDigit(r):
			//continue

		case unicode.IsPunct(r) || unicode.IsSymbol(r):
			hasSpecial = true

		default:
			return fmt.Errorf("password contains invalid characters")
		}
	}

	if !hasUpper {
		return fmt.Errorf("password must contain at least one uppercase letter")
	}

	if !hasLower {
		return fmt.Errorf("password must contain at least one lowercase letter")
	}

	if !hasSpecial {
		return fmt.Errorf("password must contain at least one special character")
	}

	return nil
}




type UpdateUserRequest struct {
	Email   string             `json:"email,omitempty" binding:"omitempty,email"`
	Name    string             `json:"name,omitempty"`
	LangKey string             `json:"lang_key,omitempty"`
}


func (self *UpdateUserRequest) CheckValidEmail() bool {
	if self.Email == "" {
		return true
	}
	return checkEmail(self.Email)
}

type AssignRolesRequest struct {
	RoleNames []string `json:"role_names"`
}

type UserDetailResponse struct {
	UserResponse
	CreatedAt time.Time    `json:"created_at"`
	UpdatedAt time.Time    `json:"updated_at"`
	Roles     []RoleDigest `json:"roles,omitempty"`
}

type RoleDigest struct {
	Name        string `json:"name"`
	DisplayName string `json:"display_name"`
}

type UserListItem struct {
	UserResponse
	Roles []RoleDigest `json:"roles,omitempty"`
}

type UserListResponse struct {
	Data     []UserListItem `json:"data"`
	PageInfo PageInfo       `json:"page_info"`
}

type ListUsersQuery struct {
	Page     int    `form:"page,default=1"`
	PageSize int    `form:"page_size,default=20"`
	Search   string `form:"search"`
}
